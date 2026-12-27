import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.stream.Collectors;

/** HotSpot HPROF 1.0.x。按段扫描，不读取对象字符串内容。大堆保留完整类型统计和单体排行。 */
final class HeapDump {
    private static final String[] PRIMITIVE = {"", "", "", "", "boolean", "char", "float", "double", "byte", "short", "int", "long"};
    private static final int[] WIDTH = {0,0,0,0,1,2,4,8,1,2,4,8};
    private static class Layout {
        long parent, loader, size;
        int[] fields;
        List<Long> statics = new ArrayList<>();
        int referent = -1;
    }
    private final Path path;
    private DataInputStream in;
    private int width, pass;
    private long left, stamp, records, total, roots, references;
    private final Map<Long,String> texts = new HashMap<>(), names = new HashMap<>();
    private final Map<Long,Long> nameIds = new HashMap<>();
    private final Map<Long,Layout> classes = new HashMap<>();
    private final Map<String,long[]> histogram = new HashMap<>();
    private final PriorityQueue<long[]> largest = new PriorityQueue<>(Comparator.comparingLong(r -> r[1]));
    private References graph;
    private boolean missing;

    HeapDump(Path path) { this.path = path; }
    private void require(boolean condition) throws IOException {
        if (!condition) throw new IOException("堆文件存在不完整或无法识别的记录");
    }
    private int byteValue() throws IOException { left--; return in.readUnsignedByte(); }
    private int u2() throws IOException { left -= 2; return in.readUnsignedShort(); }
    private long u4() throws IOException { left -= 4; return Integer.toUnsignedLong(in.readInt()); }
    private long id() throws IOException {
        if (width == 4) return u4();
        left -= 8;
        return in.readLong();
    }
    private int size(int type) throws IOException {
        if (type == 2) return width;
        require(type>=4 && type<=11);
        return WIDTH[type];
    }
    private void skip(long bytes) throws IOException {
        require(bytes >= 0 && bytes <= left);
        left -= bytes;
        while (bytes>0) {
            long skipped = in.skip(bytes);
            if (skipped == 0) { in.readByte(); skipped=1; }
            bytes -= skipped;
        }
    }
    private String name(long klass) {
        String known = names.get(klass);
        return known == null ? "未知类型 @" + Long.toHexString(klass) : known;
    }
    private static String readable(String text) {
        int dims = 0;
        while (dims < text.length() && text.charAt(dims) == '[') dims++;
        String body = text.substring(dims).replace('/','.');
        if (dims > 0) {
            if (body.startsWith("L") && body.endsWith(";")) body = body.substring(1,body.length()-1);
            else if (body.length() == 1) {
                int primitive = "ZCFDBSIJ".indexOf(body);
                if (primitive>=0) body = PRIMITIVE[primitive+4];
            }
        }
        return Insight.shortText(body+"[]".repeat(Math.min(32,dims)),200);
    }
    private void readClass() throws IOException {
        long klass = id();
        skip(4);
        long parent = id(), loader = id();
        skip(4L*width);
        long bytes = u4();
        Layout layout = new Layout();
        layout.parent = parent;
        layout.loader = loader;
        layout.size = bytes;
        for (int n=u2(); n>0; n--) {
            skip(2);
            skip(size(byteValue()));
        }
        for (int n=u2(); n>0; n--) {
            skip(width);
            int kind = byteValue();
            if (kind==2) layout.statics.add(id()); else skip(size(kind));
        }
        layout.fields = new int[u2()];
        for (int i=0;i<layout.fields.length;i++) {
            long field = id();
            if ("referent".equals(texts.get(field))) layout.referent=i;
            int kind=byteValue();
            layout.fields[i]=kind==2 ? 0 : size(kind);
        }
        if (pass==1) {
            classes.put(klass,layout);
            references += layout.statics.size()+3;
            records++;
        } else if (pass==2 && graph!=null) graph.add(klass,"类 · "+name(klass),0,-1);
        else if (pass==3) {
            graph.edge(klass,parent);
            graph.edge(klass,loader);
            if (loader!=0) graph.edge(loader,klass);
            for (long ref : layout.statics) graph.edge(klass,ref);
        }
    }
    private void instance(long owner, long klass, long bytes) throws IOException {
        if (pass == 1) references += bytes/width+1;
        if (pass == 2) {
            Layout type = classes.get(klass);
            add(owner, klass, type == null ? bytes : Math.max(bytes,type.size), -1);
        }
        if (pass!=3) { skip(bytes); return; }
        graph.edge(owner,klass);
        long end = left - bytes;
        int depth=0;
        while (klass!=0) {
            Layout layout = classes.get(klass);
            if (layout==null || ++depth>512) { missing=true; break; }
            for (int i=0;i<layout.fields.length;i++) {
                int width = layout.fields[i];
                if (width>0) skip(width);
                else {
                    long target = id();
                    if (i!=layout.referent || !name(klass).equals("java.lang.ref.Reference")) graph.edge(owner,target);
                }
            }
            klass = layout.parent;
        }
        if (left!=end) { missing=true; skip(left-end); }
    }
    private void segment() throws IOException {
        while (left>0) {
            int tag = byteValue();
            if (tag==0x20) { readClass(); continue; }
            long owner = id();
            if (tag==0x21 || tag==0x22 || tag==0x23) {
                if (pass==1) records++;
                skip(4);
                if (tag==0x21) { instance(owner,id(),u4()); continue; }
                long length = u4();
                require(length<=Integer.MAX_VALUE);
                long type = tag==0x22 ? id() : -byteValue();
                long bytes = length * (tag==0x22 ? width : size((int)-type));
                if (pass==1 && tag==0x22) references += length+1;
                if (pass==2) add(owner,type,bytes,(int)length);
                if (pass==3 && tag==0x22) {
                    graph.edge(owner,type);
                    for (int i=0;i<length;i++) graph.edge(owner,id());
                } else skip(bytes);
                continue;
            }
            switch(tag) {
                case 0xff: case 5: case 7: case 0x89: case 0x8a: case 0x8b: case 0x8c: case 0x8d: break;
                case 1: skip(width); break;
                case 2: case 3: case 8: case 0x8e: skip(8); break;
                case 4: case 6: skip(4); break;
                case 0x90: continue;
                default: throw new IOException("暂不支持这个堆转储子类型 " + tag);
            }
            if (pass==1) roots++;
            if (pass==3) graph.edge(0,owner);
        }
        require(left==0);
    }
    private void scan(int stage) throws IOException {
        pass = stage;
        try (DataInputStream stream = new DataInputStream(new BufferedInputStream(Files.newInputStream(path), 262144))) {
            in = stream;
            int n=0;
            while (stream.readUnsignedByte()!=0) require(++n<64);
            width = stream.readInt();
            require(width==4 || width==8);
            stamp = stream.readLong();
            long end = Files.size(path)-n-13;
            while (end>0) {
                int tag = stream.readUnsignedByte();
                stream.readInt();
                left = Integer.toUnsignedLong(stream.readInt());
                end -= left+9;
                require(end>=0);
                if (tag==1 && pass==1 && left<=4096) {
                    long key = id();
                    require(left>=0);
                    String value = new String(stream.readNBytes((int)left),java.nio.charset.StandardCharsets.UTF_8);
                    texts.put(key,value);
                    left = 0;
                } else if (tag==2 && pass==1) {
                    skip(4);
                    long klass = id();
                    skip(4);
                    nameIds.put(klass,id());
                } else if (tag==12 || tag==28) segment();
                skip(left);
            }
        }
    }
    private String typeOf(long type) { return type<=-4 && type>=-11 ? PRIMITIVE[(int)-type]+"[]" : name(type); }
    private void add(long id,long type,long bytes,int length) {
        String label = typeOf(type);
        total += bytes;
        long[] stat = histogram.computeIfAbsent(label, unused -> new long[2]);
        stat[0]++;
        stat[1]+=bytes;
        if (largest.size()<100 || largest.peek()[1]<bytes) {
            if (largest.size()==100) largest.remove();
            largest.add(new long[]{id,bytes,type,length});
        }
        if (graph!=null) graph.add(id,label,bytes,length);
    }
    static Map<String,Object> object(long id, String name, long bytes, int length) {
        return Insight.map("id", "0x"+Long.toHexString(id), "name",name,"bytes",bytes,"length",length<0?null:length);
    }
    Map<String,Object> read() throws IOException {
        Insight.progress("正在索引堆分段和类定义");
        scan(1);
        require(records>0);
        nameIds.forEach((key,value) -> names.put(key,readable(texts.getOrDefault(value,"未知类型"))));
        texts.clear();
        nameIds.clear();
        if (records<=2000000) graph=new References((int)records,(int)Math.min(7500000,references+roots+128));
        Insight.progress("正在统计对象类型、数组长度和大对象");
        scan(2);
        if (graph!=null) {
            Insight.progress("正在计算根引用路径和对象保留量");
            scan(3);
            if (missing) graph.complete = false;
            graph.analyse();
        }
        Set<Long> selected = new LinkedHashSet<>();
        List<Object> objects = new ArrayList<>();
        for (long[] row : largest) {
            if (graph!=null) selected.add(row[0]);
            else objects.add(object(row[0],typeOf(row[2]),row[1],(int)row[3]));
        }
        if (graph!=null) {
            selected.addAll(graph.largestRetainers());
            for (long id : selected) objects.add(graph.describe(id));
        }
        List<Object> rows = histogram.entrySet().stream().sorted(Comparator.comparingLong(e -> -e.getValue()[1])).limit(2000)
            .map(e -> Insight.map("name",e.getKey(),"count",e.getValue()[0],"bytes",e.getValue()[1])).collect(Collectors.toList());
        boolean complete = graph!=null && graph.complete;
        return Insight.map("at",stamp,"rows",rows,"objects",objects,"count",records-classes.size(),"bytes",total,"classes",histogram.size(),
            "roots",roots,"reachable",complete?graph.reachable:null,"note","按转储字段和数组数据估算，不含完整对象头与对齐。展示前 2000 种类型和前 100 个大对象。"
                + (complete?"另含保留量前 60 名，按已解析强引用计算。":"对象或引用超出预算，或引用信息不足，已省略保留量与根路径。"));
    }
}
