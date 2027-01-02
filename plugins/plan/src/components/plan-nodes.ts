/**
 * What React Flow draws the plan board with: the node kinds (the task card, the brief card, the collapsed
 * group's summary card) and the one edge kind. PlanFlow passes `nodeTypes` / `edgeTypes` straight into
 * `<ReactFlow>`; the layout adapter (lib/layout-adapter.ts) produces nodes and edges carrying these data types.
 * Importing this module is what loads the plugin's only stylesheet.
 */
import type { ComponentType, CSSProperties } from 'react';
import { createElement, Fragment } from 'react';
import { Edge, EdgeTypes, Handle, Node, NodeProps, NodeTypes, Position } from '@xyflow/react';
import type { CategoryKey } from '../lib/types';
import '../plan-theme.css';
import { BriefCard } from './BriefCard';
import { PlanEdge } from './PlanEdge';
import { SummaryCard } from './SummaryCard';
import { TaskCard } from './TaskCard';

/** The data a task card (or the brief card, id `'brief'`) carries: which task of the plan it is. */
export type TaskNodeData = { id: string };

/** The data a collapsed group's summary card carries. */
export type SummaryNodeData = { id: string; cat: CategoryKey; stage: number; tasks: string[] };

/** The data a plan edge carries: which wire, what kind, how many wires merged into it (summary edges), and the
 * port coordinates it draws between (RF has no handles on plan cards; the ports live in the layout). */
export type PlanEdgeData = {
  id: string;
  source: string;
  target: string;
  kind: 'dep' | 'proposal' | 'summary';
  times?: number;
  sx?: number;
  sy?: number;
  tx?: number;
  ty?: number;
};

/** The board's node and edge types as React Flow's props want them (`NodeProps<TaskNode>` &co in the components). */
export type TaskNode = Node<TaskNodeData, 'task'>;
export type BriefNode = Node<TaskNodeData, 'brief'>;
export type SummaryNode = Node<SummaryNodeData, 'summary'>;
export type PlanEdgeType = Edge<PlanEdgeData, 'plan'>;

/**
 * React Flow mounts an edge only when both of its endpoint nodes carry measured handles (getEdgePosition
 * returns null without them, and the edge is silently skipped — no wire would ever draw). The plan's real
 * ports live in the layout and each edge draws from its own sx/sy/tx/ty data, so every card gets one pair of
 * handles styled out of sight, purely to anchor the wire in React Flow's model. No JSX in this file, hence
 * `createElement`.
 */
const portStyle: CSSProperties = {
  visibility: 'hidden',
  width: 1,
  height: 1,
  padding: 0,
  border: 'none',
  background: 'transparent',
};

function withPorts<P extends Node>(Card: ComponentType<NodeProps<P>>): ComponentType<NodeProps<P>> {
  function Held(props: NodeProps<P>) {
    return createElement(
      Fragment,
      null,
      createElement(Handle, { type: 'target', position: Position.Left, style: portStyle, isConnectable: false }),
      createElement(Handle, { type: 'source', position: Position.Right, style: portStyle, isConnectable: false }),
      createElement(Card, props),
    );
  }
  return Held;
}

export const nodeTypes = {
  task: withPorts(TaskCard),
  brief: withPorts(BriefCard),
  summary: withPorts(SummaryCard),
} satisfies NodeTypes;
export const edgeTypes = { plan: PlanEdge } satisfies EdgeTypes;
