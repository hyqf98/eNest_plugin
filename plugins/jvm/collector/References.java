import java.util.*;

/** 紧凑的有向图。节点 1 为所有根的公共入口，0 表示没有引用。 */
final class References {
    final long[] ids, sizes;
    final String[] types;
    final int[] lengths;
    private final int[] slots, outgoing, incoming;
    private final int[] source, target, nextOut, nextIn;
    private int nodes = 1, edges;
    private int[] parent, dominator;
    private long[] retained;
    int reachable;
    boolean complete = true;

    References(int count, int maxEdges) {
        int n = count+2;
        int capacity = 16;
        while (capacity < n*2) capacity *= 2;
        slots = new int[capacity];
        ids = new long[n];
        sizes = new long[n];
        types = new String[n];
        lengths = new int[n];
        outgoing = new int[n];
        incoming = new int[n];
        source = new int[maxEdges+1];
        target = new int[maxEdges+1];
        nextOut = new int[maxEdges+1];
        nextIn = new int[maxEdges+1];
    }

    private int slot(long id) {
        int hash = Long.hashCode(id ^ (id >>> 29)) * 0x9e3779b9;
        int pos = (hash ^ (hash >>> 16)) & (slots.length - 1);
        while (slots[pos] != 0 && ids[slots[pos]] != id) pos = (pos+1) & (slots.length-1);
        return pos;
    }

    void add(long id, String type, long bytes, int length) {
        int pos = slot(id);
        if (id == 0 || slots[pos] != 0 || nodes+1 >= ids.length) throw new IllegalArgumentException("堆内对象编号重复或文件已变化");
        slots[pos] = ++nodes;
        ids[nodes] = id;
        types[nodes] = type;
        sizes[nodes] = bytes;
        lengths[nodes] = length;
    }

    void edge(long owner, long ref) {
        if (ref == 0 || !complete) return;
        int a = owner == 0 ? 1 : slots[slot(owner)];
        int b = slots[slot(ref)];
        if (a == 0 || b == 0 || a == b) return;
        if (edges+1 >= source.length) { complete = false; return; }
        source[++edges] = a;
        target[edges] = b;
        nextOut[edges] = outgoing[a];
        nextIn[edges] = incoming[b];
        incoming[b] = outgoing[a] = edges;
    }

    private void shortestPaths() {
        parent = new int[nodes+1];
        int[] queue = new int[nodes+1];
        queue[0] = 1;
        for (int i=0; i<=reachable; i++) {
            int at = queue[i];
            for (int edge=outgoing[at]; edge!=0; edge=nextOut[edge]) {
                int child = target[edge];
                if (parent[child] != 0) continue;
                parent[child] = at;
                queue[++reachable] = child;
            }
        }
    }

    // 显式栈生成逆后序，避免深链占满 Java 调用栈。
    private int[] order() {
        int[] stack = new int[nodes+1], result = new int[reachable+1];
        int[] next = outgoing.clone();
        boolean[] visited = new boolean[nodes+1];
        stack[0] = 1;
        visited[1] = true;
        int depth = 0, pos = reachable;
        while (depth >= 0) {
            int at = stack[depth];
            int edge = next[at];
            if (edge == 0) {
                result[pos--] = at;
                depth--;
            } else {
                next[at] = nextOut[edge];
                int child = target[edge];
                if (!visited[child]) {
                    stack[++depth] = child;
                    visited[child] = true;
                }
            }
        }
        return result;
    }

    /** 逆后序迭代求直接支配者，只有收敛后才汇总独占的保留量。 */
    void analyse() {
        shortestPaths();
        if (!complete || reachable == 0) { complete = false; return; }
        int[] order = order(), rank = new int[nodes+1];
        for (int i=0;i<order.length;i++) rank[order[i]]=i;
        dominator = new int[nodes+1];
        dominator[1] = 1;
        boolean changed = true;
        for (int round=0; round<50 && changed; round++) {
            changed = false;
            for (int i=1; i<order.length; i++) {
                int at = order[i], common = 0;
                for (int edge=incoming[at]; edge!=0 && common!=1; edge=nextIn[edge]) {
                    int pred = source[edge];
                    if (dominator[pred] == 0) continue;
                    if (common == 0) common = pred;
                    while (pred != common) {
                        if (rank[pred] > rank[common]) pred = dominator[pred];
                        else common = dominator[common];
                    }
                }
                if (common != dominator[at]) { dominator[at]=common; changed=true; }
            }
        }
        if (changed) { complete = false; return; }
        retained = sizes.clone();
        for (int i=reachable; i>0; i--) retained[dominator[order[i]]] += retained[order[i]];
    }

    private String label(int index) {
        return index == 1 ? "根集合" : Insight.shortText(types[index], 100) + " @" + Long.toHexString(ids[index]);
    }

    Map<String,Object> describe(long id) {
        int index = slots[slot(id)];
        Map<String,Object> info = HeapDump.object(id, types[index], sizes[index], lengths[index]);
        if (complete && parent[index] != 0) {
            info.put("retained", retained[index]);
            info.put("dominator", label(dominator[index]));
            List<String> path = new ArrayList<>();
            for (int at=index; at>1; at=parent[at]) {
                if (path.size() >= 48) { path.add("… 路径较长，已截取末端"); break; }
                path.add(label(at));
            }
            Collections.reverse(path);
            info.put("path",path);
        }
        List<String> refs = new ArrayList<>();
        for (int edge=outgoing[index]; edge!=0 && refs.size()<16; edge=nextOut[edge]) refs.add(label(target[edge]));
        info.put("children",refs);
        return info;
    }

    List<Long> largestRetainers() {
        PriorityQueue<Integer> largest = new PriorityQueue<>(Comparator.comparingLong(i -> retained[i]));
        if (complete) for (int i=2; i<=nodes; i++) {
            if (parent[i] == 0 || (largest.size() == 60 && retained[largest.peek()] >= retained[i])) continue;
            if (largest.size() == 60) largest.remove();
            largest.offer(i);
        }
        List<Long> result = new ArrayList<>();
        for (int i : largest) result.add(ids[i]);
        return result;
    }
}
