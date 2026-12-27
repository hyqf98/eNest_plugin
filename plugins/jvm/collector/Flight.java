import java.io.*;
import java.lang.management.ManagementFactory;
import java.nio.file.*;
import java.util.*;
import javax.management.MBeanServerConnection;
import jdk.jfr.consumer.*;
import jdk.management.jfr.FlightRecorderMXBean;

/** 只管理本次创建的录制。对滚动记录取停止状态副本，兼容 Java 11 的读取接口。 */
final class Flight {
    private final FlightRecorderMXBean bean;
    private long id;
    Flight(MBeanServerConnection connection) throws IOException {
        bean = ManagementFactory.newPlatformMXBeanProxy(connection, FlightRecorderMXBean.MXBEAN_NAME, FlightRecorderMXBean.class);
    }

    long start(int seconds) throws Exception {
        id = bean.newRecording();
        try {
            bean.setPredefinedConfiguration(id, seconds == 0 ? "default" : "profile");
            Map<String,String> options = new HashMap<>();
            options.put("name", "eNest-" + UUID.randomUUID());
            options.put("disk", "true");
            options.put("maxSize", "67108864");
            if (seconds == 0) options.put("maxAge", "5 m");
            options.put("duration", (seconds == 0 ? 86400 : seconds) + " s");
            bean.setRecordingOptions(id, options);
            bean.startRecording(id);
            return System.currentTimeMillis();
        } catch (Exception ex) { close(); throw ex; }
    }

    synchronized void close() {
        if (id != 0) {
            try { bean.closeRecording(id); } catch (Exception ignored) { }
            id = 0;
        }
    }

    Map<String,Object> snapshot() throws Exception {
        Path temp = Files.createTempFile("insight-", ".jfr");
        try {
            long copy = bean.cloneRecording(id, true);
            try {
                long stream = bean.openStream(copy, Map.of("blockSize", "131072"));
                try (OutputStream out = Files.newOutputStream(temp)) {
                    long size = 0;
                    byte[] chunk;
                    while ((chunk = bean.readStream(stream)) != null) {
                        size += chunk.length;
                        if (size > 96L*1024*1024) throw new IOException("记录过大，请缩短录制时间");
                        out.write(chunk);
                    }
                } finally { bean.closeStream(stream); }
            } finally { bean.closeRecording(copy); }
            return parse(temp);
        } finally { Files.deleteIfExists(temp); }
    }

    private static List<String> stack(RecordedEvent event) {
        List<String> result = new ArrayList<>();
        if (event.getStackTrace() == null) return result;
        for (RecordedFrame frame : event.getStackTrace().getFrames()) {
            if (frame.getMethod() == null || !frame.isJavaFrame()) continue;
            RecordedMethod m = frame.getMethod();
            String at = frame.getLineNumber() > 0 ? ":" + frame.getLineNumber() : "";
            result.add(Insight.shortText(m.getType().getName()+"."+m.getName()+at, 180));
            if (result.size() == 32) break;
        }
        return result;
    }

    private static String type(RecordedEvent e, String field) {
        RecordedClass value = e.getClass(field);
        return value == null ? "未知类型" : value.getName();
    }

    private static Map<String,Object> row(RecordedEvent e, String key) {
        double ms = e.getDuration().toNanos()/1000000.0;
        switch (key) {
            case "ExecutionSample": case "NativeMethodSample": return Insight.map("kind", "cpu", "name", key);
            case "ObjectAllocationSample": case "ObjectAllocationOutsideTLAB": case "ObjectAllocationInNewTLAB":
                String field = e.hasField("weight") ? "weight" : e.hasField("tlabSize") ? "tlabSize" : "allocationSize";
                return Insight.map("kind", "alloc", "name", type(e,"objectClass"), "bytes", e.getLong(field));
            case "SocketRead": case "SocketWrite": case "FileRead": case "FileWrite":
                String source = key.startsWith("Socket") ? e.getString("address") + ":" + e.getInt("port") : e.getString("path");
                return Insight.map("kind", "io", "name", key + " · " + Insight.shortText(String.valueOf(source), 160),
                    "bytes", e.getLong(key.endsWith("Read") ? "bytesRead" : "bytesWritten"), "ms", ms);
            case "ThreadPark": case "JavaMonitorEnter": case "JavaMonitorWait":
                return Insight.map("kind", "lock", "name", key + " · " + type(e,key.equals("ThreadPark") ? "parkedClass" : "monitorClass"), "ms", ms);
            case "VirtualThreadPinned": return Insight.map("kind", "pin", "name", "虚拟线程占住载体线程", "ms", ms);
            case "GarbageCollection": return Insight.map("kind", "gc", "name", e.getString("name") + " · " + e.getString("cause"), "ms", ms);
            case "GCPhasePause": return Insight.map("kind", "pause", "name", e.getString("name"), "ms", ms);
            default: return null;
        }
    }

    static Map<String,Object> parse(Path path) throws IOException {
        Insight.progress("正在按时间整理方法、分配、锁和读写事件");
        long from = Long.MAX_VALUE, to = 0;
        Map<Long,Map<String,Object>> frames = new TreeMap<>();
        List<Map<String,Object>> rows = new ArrayList<>();
        Random random = new Random(17);
        int seen = 0, unsupported = 0;
        Map<String,Object> env = new LinkedHashMap<>();
        try (RecordingFile recording = new RecordingFile(path)) {
            while (recording.hasMoreEvents()) {
                RecordedEvent event = recording.readEvent();
                long at = event.getStartTime().toEpochMilli();
                long second = (at/1000)*1000;
                from = Math.min(from, at);
                to = Math.max(to, event.getEndTime().toEpochMilli());
                String key = event.getEventType().getName();
                if (!key.startsWith("jdk.")) continue;
                key = key.substring(4);
                try {
                    if (key.equals("JVMInformation")) {
                        env.put("vm", event.getString("jvmName"));
                        env.put("version", event.getString("jvmVersion"));
                        env.put("args", Arrays.stream(String.valueOf(event.getString("jvmArguments")).split("\\s+"))
                            .filter(s -> s.matches("-X(?:m[sxn]|ss)\\d+\\w?|-XX:[A-Za-z0-9]+=[.0-9]+[kKmMgG]?" )).limit(80).collect(java.util.stream.Collectors.toList()));
                    }
                    if (key.equals("CPULoad") || key.equals("GCHeapSummary") || key.equals("JavaThreadStatistics")) {
                        Map<String,Object> frame = frames.computeIfAbsent(second, s -> Insight.map("at", s));
                        if (key.equals("CPULoad")) frame.put("cpu", (event.getFloat("jvmUser")+event.getFloat("jvmSystem"))*100);
                        if (key.equals("GCHeapSummary")) frame.put("heap",event.getLong("heapUsed"));
                        if (key.equals("JavaThreadStatistics")) frame.put("threads",event.getLong("activeCount"));
                        if (frames.size() > 3600) frames.remove(frames.keySet().iterator().next());
                    }
                    Map<String,Object> row = row(event, key);
                    if (row == null) continue;
                    int index = seen < 8000 ? seen : random.nextInt(seen+1);
                    seen++;
                    if (index >= 8000) continue;
                    row.put("at", at);
                    RecordedThread thread = event.hasField("sampledThread") ? event.getThread("sampledThread") : event.getThread();
                    if (thread != null) row.put("thread", Insight.shortText(String.valueOf(thread.getJavaName()), 96));
                    row.put("stack", stack(event));
                    if (index == rows.size()) rows.add(row); else rows.set(index, row);
                } catch (IllegalArgumentException | NullPointerException ignored) { unsupported++; }
            }
        }
        if (from == Long.MAX_VALUE) throw new IOException("录制中没有事件");
        // 均匀抽样控制跨进程结果大小。优先保留完整调用链，不截断成不完整的消息。
        Collections.shuffle(rows, random);
        int budget = 1550000, keep = 0;
        for (Map<String,Object> row : rows) {
            budget -= row.toString().length()+80;
            if (budget <= 0) break;
            keep++;
        }
        rows.subList(keep,rows.size()).clear();
        rows.sort(Comparator.comparingLong(r -> (long)r.get("at")));
        return Insight.map("frames", frames.values(), "events", rows, "env", env, "from", from, "to", to,
            "note", "已读取 " + seen + " 条分析事件" + (keep < seen ? "，均匀抽取 " + keep + " 条展示" : "")
                + (unsupported > 0 ? "，跳过 " + unsupported + " 条版本不匹配的事件" : ""));
    }
}
