import com.sun.management.GarbageCollectionNotificationInfo;
import com.sun.management.GcInfo;
import com.sun.management.HotSpotDiagnosticMXBean;
import java.lang.management.*;
import java.util.*;
import java.nio.file.*;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.stream.Collectors;
import javax.management.*;
import javax.management.openmbean.CompositeData;

/** 同一条本机管理连接读取运行参数、内存池、回收通知和平台线程。 */
final class Metrics {
    private final MBeanServerConnection server;
    private final RuntimeMXBean runtime;
    private final MemoryMXBean memory;
    private final ClassLoadingMXBean classes;
    private final com.sun.management.ThreadMXBean threads;
    private final com.sun.management.OperatingSystemMXBean os;
    private final List<MemoryPoolMXBean> pools;
    private final List<BufferPoolMXBean> buffers;
    private final List<GarbageCollectorMXBean> collectors;
    private final Queue<Object> events = new ConcurrentLinkedQueue<>();
    private final Set<String> heapPools = new HashSet<>();
    private final long start;
    private long lastTime, lastCpu, allocated = -1;
    private long[] previousIds = new long[0], previousBytes = new long[0];
    private Map<Long,Long> lastThreadCpu = new HashMap<>();
    private long lastDump;

    Metrics(MBeanServerConnection server) throws Exception {
        this.server = server;
        runtime = ManagementFactory.getPlatformMXBean(server, RuntimeMXBean.class);
        memory = ManagementFactory.getPlatformMXBean(server, MemoryMXBean.class);
        classes = ManagementFactory.getPlatformMXBean(server, ClassLoadingMXBean.class);
        threads = ManagementFactory.getPlatformMXBean(server, com.sun.management.ThreadMXBean.class);
        os = ManagementFactory.getPlatformMXBean(server, com.sun.management.OperatingSystemMXBean.class);
        pools = ManagementFactory.getPlatformMXBeans(server, MemoryPoolMXBean.class);
        buffers = ManagementFactory.getPlatformMXBeans(server, BufferPoolMXBean.class);
        collectors = ManagementFactory.getPlatformMXBeans(server, GarbageCollectorMXBean.class);
        start = runtime.getStartTime();
        for (MemoryPoolMXBean pool : pools) if (pool.getType() == MemoryType.HEAP) heapPools.add(pool.getName());
        for (GarbageCollectorMXBean collector : collectors) {
            try { server.addNotificationListener(collector.getObjectName(), this::onGc, null, null); }
            catch (Exception ignored) { /* 不支持通知的回收器仍有累计计数 */ }
        }
    }

    private long used(Map<String, MemoryUsage> spaces) {
        return spaces.entrySet().stream().filter(e -> heapPools.contains(e.getKey())).mapToLong(e -> e.getValue().getUsed()).sum();
    }

    private void onGc(Notification event, Object unused) {
        if (!GarbageCollectionNotificationInfo.GARBAGE_COLLECTION_NOTIFICATION.equals(event.getType())) return;
        GarbageCollectionNotificationInfo info = GarbageCollectionNotificationInfo.from((CompositeData)event.getUserData());
        GcInfo gc = info.getGcInfo();
        if (events.size() >= 512) events.poll();
        events.add(Insight.map("kind", "gc", "name", info.getGcName() + " · " + info.getGcCause(), "at", start + gc.getEndTime(),
            "ms", gc.getDuration(), "before", used(gc.getMemoryUsageBeforeGc()), "after", used(gc.getMemoryUsageAfterGc())));
    }

    Map<String,Object> environment() throws Exception {
        Map<String,String> flags = new LinkedHashMap<>();
        HotSpotDiagnosticMXBean diagnostic = ManagementFactory.getPlatformMXBean(server, HotSpotDiagnosticMXBean.class);
        for (String key : List.of("InitialHeapSize", "MaxHeapSize", "MinHeapSize", "SoftMaxHeapSize", "ThreadStackSize",
                "MetaspaceSize", "MaxMetaspaceSize", "MaxDirectMemorySize", "NewSize", "MaxNewSize", "MaxRAM",
                "InitialRAMPercentage", "MaxRAMPercentage", "MinRAMPercentage", "SurvivorRatio", "NewRatio", "ReservedCodeCacheSize",
                "G1HeapRegionSize", "CompressedClassSpaceSize", "MaxGCPauseMillis", "ParallelGCThreads", "ConcGCThreads",
                "UseCompressedOops", "UseContainerSupport", "NativeMemoryTracking", "ActiveProcessorCount",
                "UseG1GC", "UseSerialGC", "UseParallelGC", "UseZGC", "UseShenandoahGC", "UseConcMarkSweepGC")) {
            try { flags.put(key, diagnostic.getVMOption(key).getValue()); } catch (Exception ignored) { /* 不同版本参数有差异 */ }
        }
        // 只准许内存、编译和回收策略选项离开采集端，过滤应用属性、密钥和路径。
        List<String> args = runtime.getInputArguments().stream().filter(arg -> arg.matches(
            "-X(?:m[sxn]|ss)[0-9]+[kKmMgGtT]?|-XX:(?:[+-][A-Za-z0-9]+|[A-Za-z0-9]+=(?:[0-9.]+[kKmMgGtT]?|summary|detail|off|true|false))"))
            .limit(128).collect(Collectors.toList());
        Map<String,Object> info = Insight.map("version", runtime.getSpecVersion(), "vm", runtime.getVmName() + " " + runtime.getVmVersion(),
            "os", os.getName() + " · " + os.getArch(), "cores", os.getAvailableProcessors(), "started", start, "args", args,
            "collectors", collectors.stream().map(GarbageCollectorMXBean::getName).collect(Collectors.toList()), "flags", flags,
            "recording", server.isRegistered(new ObjectName("jdk.management.jfr:type=FlightRecorder")));
        if (System.getenv("ENEST_INSIGHT_CONTAINER") != null) {
            long limit = number("memory.max", "memory/memory.limit_in_bytes");
            if (limit > 0 && limit < (1L<<60)) info.put("limit", limit);
            String quota = read("cpu.max");
            if (quota.isEmpty()) quota = read("cpu/cpu.cfs_quota_us") + " " + read("cpu/cpu.cfs_period_us");
            info.put("quota", quota.trim());
        }
        return info;
    }

    private static String read(String name) {
        try { return Files.readString(Path.of("/sys/fs/cgroup", name)).trim(); }
        catch (Exception ignored) { return ""; }
    }
    private static long number(String... paths) {
        for (String path : paths) try { return Long.parseLong(read(path)); } catch (NumberFormatException ignored) { }
        return -1;
    }

    Map<String,Object> sample() throws Exception {
        long up = runtime.getUptime();
        long cpu = os.getProcessCpuTime();
        MemoryUsage heap = memory.getHeapMemoryUsage();
        Map<String,Object> data = Insight.map("at", start + up, "uptime", up, "heap", heap.getUsed(), "committed", heap.getCommitted(),
            "max", heap.getMax(), "nonHeap", memory.getNonHeapMemoryUsage().getUsed(), "classes", classes.getLoadedClassCount(),
            "unloaded", classes.getUnloadedClassCount(), "threads", threads.getThreadCount(),
            "gcCount", collectors.stream().mapToLong(c -> Math.max(0,c.getCollectionCount())).sum(),
            "gcMs", collectors.stream().mapToLong(c -> Math.max(0,c.getCollectionTime())).sum());
        if (lastTime > 0 && up > lastTime && cpu >= lastCpu && lastCpu >= 0) {
            data.put("cpu", (cpu-lastCpu)/10000.0/(up-lastTime)/Math.max(1,os.getAvailableProcessors()));
        } else {
            double load = os.getProcessCpuLoad();
            if (load >= 0) data.put("cpu", load*100);
        }
        for (BufferPoolMXBean pool : buffers) {
            if (pool.getName().equals("direct") || pool.getName().equals("mapped")) data.put(pool.getName(), pool.getMemoryUsed());
        }
        List<Object> regions = new ArrayList<>();
        for (MemoryPoolMXBean pool : pools) {
            MemoryUsage usage = pool.getUsage();
            if (usage != null) regions.add(Insight.map("name", pool.getName(), "used", usage.getUsed(), "max", usage.getMax(), "committed", usage.getCommitted()));
        }
        data.put("pools", regions);
        CompilationMXBean compiler = ManagementFactory.getPlatformMXBean(server, CompilationMXBean.class);
        if (compiler != null && compiler.isCompilationTimeMonitoringSupported()) data.put("compile", compiler.getTotalCompilationTime());
        long[] ids = threads.getAllThreadIds();
        if (ids.length <= 10000) {
            int blocked=0, waiting=0, runnable=0;
            for (ThreadInfo thread : threads.getThreadInfo(ids, 0)) if (thread != null) {
                switch (thread.getThreadState()) {
                    case BLOCKED: blocked++; break;
                    case TIMED_WAITING: case WAITING: waiting++; break;
                    case RUNNABLE: runnable++; break;
                    default: break;
                }
            }
            data.put("blocked", blocked);
            data.put("waiting", waiting);
            data.put("runnable", runnable);
            if (threads.isThreadAllocatedMemorySupported() && threads.isThreadAllocatedMemoryEnabled()) {
                long[] sizes = threads.getThreadAllocatedBytes(ids);
                Map<Long,Long> previous = new HashMap<>();
                for (int i=0; i<previousIds.length; i++) previous.put(previousIds[i], previousBytes[i]);
                long delta = 0;
                for (int i=0; i<ids.length; i++) delta += Math.max(0, sizes[i] - Math.max(0,previous.getOrDefault(ids[i],0L)));
                if (allocated >= 0 && up > lastTime) data.put("allocation", delta*1000.0/(up-lastTime));
                previousIds = ids;
                previousBytes = sizes;
                allocated = delta;
            }
        }
        if (System.getenv("ENEST_INSIGHT_CONTAINER") != null) {
            long current = number("memory.current", "memory/memory.usage_in_bytes");
            if (current >= 0) data.put("containerUsed", current);
            for (String path : List.of("cpu.stat", "cpu/cpu.stat")) {
                for (String line : read(path).split("\n")) if (line.startsWith("nr_throttled ")) data.put("throttled", Long.parseLong(line.substring(13).trim()));
            }
        }
        lastTime = up;
        lastCpu = cpu;
        List<Object> batch = new ArrayList<>();
        while (batch.size() < 512) {
            Object event = events.poll();
            if (event == null) break;
            batch.add(event);
        }
        return Insight.map("frame", data, "events", batch);
    }

    Map<String,Object> threads() throws Exception {
        long[] ids = threads.getAllThreadIds();
        int total = ids.length;
        if (ids.length > 10000) ids = Arrays.copyOf(ids, 10000);
        if (lastDump == 0 && threads.isThreadCpuTimeSupported() && threads.isThreadCpuTimeEnabled()) {
            saveCpu(ids, threads.getThreadCpuTime(ids));
            Thread.sleep(250);
        }
        long now = System.nanoTime();
        long[] times = threads.isThreadCpuTimeSupported() && threads.isThreadCpuTimeEnabled() ? threads.getThreadCpuTime(ids) : null;
        long[] sizes = threads.isThreadAllocatedMemorySupported() && threads.isThreadAllocatedMemoryEnabled() ? threads.getThreadAllocatedBytes(ids) : null;
        long[] dead = threads.isSynchronizerUsageSupported() ? threads.findDeadlockedThreads() : threads.findMonitorDeadlockedThreads();
        Set<Long> cycle = new HashSet<>();
        if (dead != null) for (long id : dead) cycle.add(id);
        Map<Long,Double> loads = new HashMap<>();
        if (times != null) for (int i=0; i<ids.length; i++) {
            long previous = lastThreadCpu.getOrDefault(ids[i], -1L);
            if (previous >= 0 && times[i] >= previous) loads.put(ids[i], (times[i]-previous)*100.0/Math.max(1, now-lastDump));
        }
        if (times != null) saveCpu(ids, times);
        // 把死锁、阻塞、活跃线程排在前面，限制输出和回溯深度。
        List<ThreadInfo> list = Arrays.stream(threads.getThreadInfo(ids, 0)).filter(Objects::nonNull).collect(Collectors.toList());
        list.sort(Comparator.comparing((ThreadInfo t) -> !cycle.contains(t.getThreadId()))
            .thenComparing(t -> t.getThreadState() != Thread.State.BLOCKED)
            .thenComparing(t -> -loads.getOrDefault(t.getThreadId(), 0.0)));
        long[] top = list.stream().limit(600).mapToLong(ThreadInfo::getThreadId).toArray();
        List<Object> result = new ArrayList<>();
        int remaining = 600000;
        Map<Long,Long> byId = new HashMap<>();
        if (sizes != null) for (int i=0; i<ids.length; i++) byId.put(ids[i], sizes[i]);
        boolean monitors = threads.isObjectMonitorUsageSupported();
        boolean synchronizers = threads.isSynchronizerUsageSupported();
        ThreadInfo[] details = runtime.getSpecVersion().startsWith("1.") ? threads.getThreadInfo(top, monitors, synchronizers)
            : threads.getThreadInfo(top, monitors, synchronizers, 96);
        for (ThreadInfo t : details) {
            if (t == null) continue;
            List<String> frames = new ArrayList<>();
            for (StackTraceElement frame : t.getStackTrace()) {
                if (remaining <= 0 || frames.size() >= 96) break;
                String text = Insight.shortText(frame.toString(), 320);
                frames.add(text);
                remaining -= text.length();
            }
            List<String> locks = new ArrayList<>();
            for (MonitorInfo m : t.getLockedMonitors()) if (locks.size()<24) locks.add(m.toString());
            for (LockInfo lock : t.getLockedSynchronizers()) if (locks.size()<24) locks.add(lock.toString());
            long id = t.getThreadId();
            result.add(Insight.map("id", String.valueOf(id), "name", Insight.shortText(t.getThreadName(), 160), "state", t.getThreadState().name(),
                "frames", frames, "locks", locks, "cpu", loads.get(id), "allocated", byId.get(id), "dead", cycle.contains(id),
                "owner", t.getLockOwnerId() < 0 ? null : String.valueOf(t.getLockOwnerId()), "wait", t.getLockName(),
                "waited", t.getWaitedTime(), "blocked", t.getBlockedTime()));
        }
        return Insight.map("at", start + runtime.getUptime(), "threads", result, "total", total);
    }

    private void saveCpu(long[] ids, long[] times) {
        lastDump = System.nanoTime();
        lastThreadCpu.clear();
        for (int i=0; i<ids.length; i++) lastThreadCpu.put(ids[i], times[i]);
    }

    String diagnostic(String operation, String... args) throws Exception {
        ObjectName bean = new ObjectName("com.sun.management:type=DiagnosticCommand");
        String text = (String)server.invoke(bean, operation, new Object[]{args}, new String[]{String[].class.getName()});
        return Insight.shortText(text, 850000);
    }

    String histogram() throws Exception { return diagnostic("gcClassHistogram", "-all"); }
}
