import type { ActivityDagEdge, ActivityDagRun } from "./activityTypes";

/** Preserve repeated full-source edges and fill only dependency occurrences
 *  omitted by a partial live projection. */
export function mergeDagEdges(run: ActivityDagRun): readonly ActivityDagEdge[] {
  const edgeCounts = new Map<string, number>();
  const edges: ActivityDagEdge[] = [];
  const keyOf = (from: string, to: string): string => `${from}\u0000${to}`;
  for (const edge of run.edges) {
    const key = keyOf(edge.from, edge.to);
    edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
    edges.push(edge);
  }
  const dependencyCounts = new Map<string, number>();
  for (const node of run.nodes) {
    for (const from of node.dependsOn) {
      const key = keyOf(from, node.id);
      const count = (dependencyCounts.get(key) ?? 0) + 1;
      dependencyCounts.set(key, count);
      if (count <= (edgeCounts.get(key) ?? 0)) continue;
      edgeCounts.set(key, count);
      edges.push({ from, to: node.id });
    }
  }
  return edges;
}
