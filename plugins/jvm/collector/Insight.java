import com.sun.tools.attach.VirtualMachine;
import javax.management.MBeanServerConnection;
import javax.management.remote.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;

/** 采集器只通过标准输入输出与自己的后端通信。远程断线由心跳和输入流结束双重回收。 */
public final class Insight {
    private static volatile long lastContact = System.nanoTime();
    private static final PrintWriter OUT = new PrintWriter(new OutputStreamWriter(System.out, StandardCharsets.UTF_8), true);
    private static volatile Flight recording;

    static Map<String, Object> map(Object... pairs) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) if (pairs[i + 1] != null) result.put((String)pairs[i], pairs[i+1]);
        return result;
    }

    static void progress(String label) { send(map("progress", label)); }

    // 自带的采集器可直接在远端 Java 11 上运行，无需下载序列化依赖。
    private static void json(StringBuilder out, Object value) {
        if (value == null || value instanceof Number || value instanceof Boolean) {
            out.append(value);
        } else if (value instanceof Map) {
            out.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> field : ((Map<?, ?>)value).entrySet()) {
                if (!first) out.append(',');
                first = false;
                json(out, field.getKey());
                out.append(':');
                json(out, field.getValue());
            }
            out.append('}');
        } else if (value instanceof Iterable) {
            out.append('[');
            boolean first = true;
            for (Object item : (Iterable<?>)value) {
                if (!first) out.append(',');
                first = false;
                json(out, item);
            }
            out.append(']');
        } else {
            out.append('"');
            String s = value.toString();
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                if (c == '"' || c == '\\') out.append('\\').append(c);
                else if (c < 32) out.append(' ');
                else out.append(c);
            }
            out.append('"');
        }
    }

    private static synchronized void send(Object value) {
        StringBuilder out = new StringBuilder();
        json(out, value);
        OUT.println(out);
    }

    static String shortText(String value, int limit) {
        return value.length() <= limit ? value : value.substring(0, limit) + "…";
    }

    static void stop() {
        Flight current = recording;
        if (current != null) current.close();
        recording = null;
    }

    public static void main(String[] args) {
        try {
            if (args[0].equals("file")) {
                Path path = Path.of(args[1]);
                try (InputStream in = Files.newInputStream(path)) {
                    String header = new String(in.readNBytes(12), StandardCharsets.US_ASCII);
                    if (header.startsWith("JAVA PROFILE")) send(map("data", map("heap", new HeapDump(path).read())));
                    else if (header.startsWith("FLR")) send(map("data", Flight.parse(path)));
                    else throw new IOException("请选择 Java 堆转储或飞行记录文件");
                }
                return;
            }
            watch();
            VirtualMachine vm = VirtualMachine.attach(args[0]);
            String address;
            try {
                address = vm.getAgentProperties().getProperty("com.sun.management.jmxremote.localConnectorAddress");
                if (address == null) address = vm.startLocalManagementAgent();
            } finally { vm.detach(); }
            try (JMXConnector client = JMXConnectorFactory.connect(new JMXServiceURL(address))) {
                serve(client.getMBeanServerConnection());
            }
        } catch (OutOfMemoryError ex) {
            send(map("error", "这份文件超出分析内存预算，请缩短录制或改用对象统计。"));
        } catch (Throwable ex) {
            send(map("error", args[0].equals("file") ? "文件无法解析，检查文件是否完整及本机 Java 版本。" + shortText(String.valueOf(ex.getMessage()), 160)
                : "无法连接这个进程。请检查启动账号、Java 版本及是否禁用了诊断连接。"));
        } finally { stop(); }
    }

    private static void watch() {
        Runtime.getRuntime().addShutdownHook(new Thread(Insight::stop));
        ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread thread = new Thread(r, "insight-expiry");
            thread.setDaemon(true);
            return thread;
        });
        timer.scheduleAtFixedRate(() -> {
            if (System.nanoTime() - lastContact > TimeUnit.SECONDS.toNanos(90)) System.exit(0);
        }, 15, 15, TimeUnit.SECONDS);
    }

    private static void serve(MBeanServerConnection connection) throws Exception {
        Metrics metrics = new Metrics(connection);
        send(map("data", metrics.environment()));
        BufferedReader reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        String line;
        while ((line = reader.readLine()) != null) {
            lastContact = System.nanoTime();
            if (line.equals("quit")) break;
            if (line.equals("ping")) continue;
            try {
                Object value;
                switch (line.split(" ")[0]) {
                    case "sample": value = metrics.sample(); break;
                    case "threads": value = metrics.threads(); break;
                    case "histogram": value = metrics.histogram(); break;
                    case "native": value = metrics.diagnostic("vmNativeMemory", "summary", "scale=KB"); break;
                    case "loaders": value = metrics.diagnostic("vmClassloaderStats"); break;
                    case "record":
                        stop();
                        recording = new Flight(connection);
                        value = recording.start(Integer.parseInt(line.substring(7)));
                        break;
                    case "snapshot":
                        if (recording == null) throw new IOException("没有正在进行的录制");
                        value = recording.snapshot();
                        break;
                    case "stop": stop(); value = true; break;
                    default: throw new IOException("未知采集操作");
                }
                send(map("data", value));
            } catch (java.rmi.ConnectException | java.rmi.NoSuchObjectException ex) {
                break;
            } catch (Exception | LinkageError ex) {
                send(map("error", "采集失败，请检查目标进程的诊断能力和磁盘空间。" + shortText(String.valueOf(ex.getMessage()), 160)));
            }
        }
    }
}
