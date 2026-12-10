export * from './types';
export * from './state';
export * from './step';
export * from './bump';
export * from './ascii';
export * from './session';
export * from './replay';
export * from './solutionFile';
export * from './trigram';
export * from './fingerprint';
export * from './validate';
export * from './medals';
export * from './progress';
export * from './solver';
// arcade mode (prototype): an endless strip, a red zone, falling rocks
export * as arcade from './arcade/world';
export { CHUNKS as ARCADE_CHUNKS } from './arcade/chunks';
// compact model: shared with the GPU engine (@puzzlecave/gpu), same macro-state encoding
export {
  CompactModel,
  FREE,
  WALL,
  WATER,
  EXIT,
  KEY,
  DOOR,
  BLOCK,
  type Successor,
  type SuccessorSink,
} from './compactModel';
export { UNREACHABLE } from './solverBound';
export * from './solverV2';
export * from './solverNaive';
export * from './improve';
export {
  planSolution,
  type EventKind,
  type KindStats,
  type PlanOptions,
  type PlanResult,
  type PlanStats,
} from './planner/plan';
export { reachSubgoal, restrict, type Restriction, type SubgoalResult } from './planner/subgoal';
export {
  deriveStages,
  formatStage,
  formatStages,
  parseStages,
  runStages,
  type RunStagesOptions,
  type RunStagesResult,
  type Stage,
  type StageReport,
} from './planner/stages';
export {
  baseOrder,
  exploreLevel,
  inlineRunner,
  mutate,
  polish,
  Rebuilder,
  screenVariants,
  segmentSolution,
  structuralPass,
  unitText,
  type CandidateOutcome,
  type CandidateRunner,
  type RebuildOptions,
  type ExploreModel,
  type PassOptions,
  type PassResult,
  type ExploreOptions,
  type ExploreResult,
  type Unit,
} from './planner/explore';
export { railsPass, type RailsOptions, type RailsResult } from './planner/rails';
export { DeadlockAnalysis, type DeadReason, type ExitEntrance } from './deadlock';
// building blocks of external searches (long-run mode in @puzzlecave/tools)
export { CompactBound } from './compactBound';
export { StrongBound, type StrongBoundOptions } from './strongBound';
export { hashWords } from './compactStore';
