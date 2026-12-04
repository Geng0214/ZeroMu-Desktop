import { watch } from "vue";
import type { GraphNode, useVueFlow } from "@vue-flow/core";
import { finishGroupDrag, getSelectionRoots } from "./selectionNodes";

type Interval = [start: number, end: number];
type NodeBox = { x: number; y: number; width: number; height: number };
const nodeGap = 48;

function dimension(measured: number, configured: unknown, fallback: number) {
  const pixels = typeof configured === "string" && /^\d+(?:\.\d+)?px$/.test(configured) ? Number.parseFloat(configured) : configured;
  if (Number.isFinite(measured) && measured > 0) return measured;
  return typeof pixels === "number" && Number.isFinite(pixels) && pixels > 0 ? pixels : fallback;
}

function nodeBox(node: GraphNode): NodeBox {
  const style = typeof node.style === "object" && !Array.isArray(node.style) ? node.style : undefined;
  // ACT: 连续添加时尺寸可能尚未测量，先使用本机常用节点的保守占位。
  return {
    ...node.position,
    width: dimension(node.dimensions.width, node.width ?? style?.width, 400),
    height: dimension(node.dimensions.height, node.height ?? style?.height, 320),
  };
}

function distance(intervals: Interval[], step: number, reverse = false) {
  const sorted = reverse ? intervals.map(([start, end]): Interval => [-end, -start]) : intervals;
  sorted.sort((left, right) => left[0] - right[0]);
  let offset = 0;
  for (const [start, end] of sorted) {
    if (start >= offset) break;
    if (end > offset) offset = Math.ceil(end / step) * step;
  }
  return offset;
}

function avoidNodeOverlap(nodes: GraphNode[], candidates: GraphNode[], grid: [number, number] = [1, 1], added = false) {
  const moving = getSelectionRoots(candidates, nodes).filter(node => !node.hidden);
  if (!moving.length || moving.some(node => node.extent || node.draggable === false && !added)) return;

  const movingIds = new Set(moving.map(node => node.id));
  const siblings = new Map<string | undefined, NodeBox[]>();
  for (const node of nodes) {
    if (node.hidden || movingIds.has(node.id)) continue;
    const boxes = siblings.get(node.parentNode) ?? [];
    boxes.push(nodeBox(node));
    siblings.set(node.parentNode, boxes);
  }

  const horizontal: Interval[] = [];
  const vertical: Interval[] = [];
  let needsSpace = false;
  for (const node of moving) {
    const box = nodeBox(node);
    for (const other of siblings.get(node.parentNode) ?? []) {
      const left = other.x - (box.x + box.width);
      const right = other.x + other.width - box.x;
      const top = other.y - (box.y + box.height);
      const bottom = other.y + other.height - box.y;
      const nearX = left < nodeGap && right > -nodeGap;
      const nearY = top < nodeGap && bottom > -nodeGap;
      if (nearY) horizontal.push([left - nodeGap, right + nodeGap]);
      if (nearX) vertical.push([top - nodeGap, bottom + nodeGap]);
      needsSpace ||= added ? nearX && nearY : left < 0 && right > 0 && top < 0 && bottom > 0;
    }
  }
  if (!needsSpace) return;

  const [stepX, stepY] = grid;
  // ACT: 只比较上下左右的最短安全位移，整批同步平移，保留各节点之间的排布。
  const offsets = [
    { x: distance(horizontal, stepX), y: 0 },
    { x: 0, y: distance(vertical, stepY) },
    { x: -distance(horizontal, stepX, true), y: 0 },
    { x: 0, y: -distance(vertical, stepY, true) },
  ];
  const { x, y } = offsets.reduce((nearest, offset) => Math.abs(offset.x || offset.y) < Math.abs(nearest.x || nearest.y) ? offset : nearest);
  for (const node of moving) node.position = { x: node.position.x + x, y: node.position.y + y };
}

export function installNodePlacement(flow: ReturnType<typeof useVueFlow>) {
  let knownIds = new Set<string>();
  // 加载和撤销通过 setNodes 换整张表，加节点事件只处理本次实际加入的对象。
  watch(flow.nodes, nodes => { knownIds = new Set(nodes.map(node => node.id)); }, { immediate: true, flush: "sync" });
  flow.onNodesChange(changes => {
    const added: GraphNode[] = [];
    for (const change of changes) {
      if (change.type === "remove") knownIds.delete(change.id);
      if (change.type !== "add" || knownIds.has(change.item.id)) continue;
      const node = flow.findNode(change.item.id);
      if (!node) continue;
      knownIds.add(node.id);
      added.push(node);
    }
    if (added.length) avoidNodeOverlap(flow.getNodes.value, added, flow.snapToGrid.value ? flow.snapGrid.value : undefined, true);
  });
}

export function settleNodeDrag(flow: ReturnType<typeof useVueFlow>, dragged: GraphNode[]) {
  const nodes = flow.getNodes.value;
  finishGroupDrag(nodes, dragged, roots => avoidNodeOverlap(nodes, roots, flow.snapToGrid.value ? flow.snapGrid.value : undefined));
}
