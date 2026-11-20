// 백엔드가 가져다 쓰는 입구.
//   import { askQuestion, createGenerator, configFromEnv, createNl2SqlPool, dbConfigFromEnv } from '../../llm/src/index.ts';
export { askQuestion, extractGameIds, GAME_ID_COLUMN } from './nl2sql.ts';
export type { AskOptions, AskResult, Attempt, Status } from './nl2sql.ts';
export { validateSql, stripFences } from './validate.ts';
export type { ValidateResult, ValidateOptions } from './validate.ts';
export { runNl2Sql, createNl2SqlPool, dbConfigFromEnv, loadTagNames, SqlExecError } from './run.ts';
export type { QueryResult, DbConfig } from './run.ts';
export { createGenerator, configFromEnv, DEFAULT_MODELS, LlmError } from './llm-client.ts';
export type { SqlGenerator, LlmConfig, Provider, Turn, GenOutput } from './llm-client.ts';
export { buildSystemPrompt } from './prompt.ts';
export type { PromptVariant } from './prompt.ts';
export { DB_OBJECTS, ALLOWED_OBJECTS } from './schema.ts';
export { TAG_KO } from './tag-ko.ts';
