export interface ZodIssue {
  code: string;
  path: (string | number)[];
  message: string;
}

export interface ZodError<T = any> {
  issues: ZodIssue[];
  errors: ZodIssue[];
  message: string;
}

export interface RefinementCtx {
  addIssue(issue: { code?: string; path?: (string | number)[]; message: string }): void;
  path: (string | number)[];
}

export type SafeParseReturnType<O> =
  | { success: true; data: O; error?: never }
  | { success: false; error: ZodError<O>; data?: never };

export interface ZodType<O = any> {
  _output: O;
  parse(data: unknown): O;
  safeParse(data: unknown): SafeParseReturnType<O>;
  optional(): ZodType<O | undefined>;
  nullable(): ZodType<O | null>;
  default(def: NonNullable<O>): ZodType<NonNullable<O>>;
  refine(check: (val: O) => unknown, message?: string | { message?: string }): ZodType<O>;
  superRefine(check: (val: O, ctx: RefinementCtx) => void): ZodType<O>;
}

export interface ZodString extends ZodType<string> {
  trim(): ZodString;
  min(len: number, message?: string): ZodString;
  max(len: number, message?: string): ZodString;
  regex(re: RegExp, message?: string): ZodString;
  optional(): ZodType<string | undefined>;
  nullable(): ZodType<string | null>;
}

export interface ZodNumber extends ZodType<number> {
  int(message?: string): ZodNumber;
  gt(val: number, message?: string): ZodNumber;
  gte(val: number, message?: string): ZodNumber;
  min(val: number, message?: string): ZodNumber;
  max(val: number, message?: string): ZodNumber;
  finite(message?: string): ZodNumber;
  positive(message?: string): ZodNumber;
  nonnegative(message?: string): ZodNumber;
  optional(): ZodType<number | undefined>;
  nullable(): ZodType<number | null>;
}

export interface ZodArray<T extends ZodType<any>> extends ZodType<T["_output"][]> {
  min(len: number, message?: string): ZodArray<T>;
  max(len: number, message?: string): ZodArray<T>;
  nonempty(message?: string): ZodArray<T>;
}

export type InferShape<S extends Record<string, ZodType<any>>> = {
  [K in keyof S]: S[K]["_output"];
};

export interface ZodObject<S extends Record<string, ZodType<any>> = Record<string, any>> extends ZodType<InferShape<S>> {
  passthrough(): ZodObject<S>;
  strict(): ZodObject<S>;
}

export interface ZodNamespace {
  ZodIssueCode: {
    custom: "custom";
    [key: string]: string;
  };
  string(params?: Record<string, unknown>): ZodString;
  number(params?: Record<string, unknown>): ZodNumber;
  boolean(params?: Record<string, unknown>): ZodType<boolean>;
  null(): ZodType<null>;
  any(): ZodType<any>;
  unknown(): ZodType<unknown>;
  enum<const T extends readonly [string, ...string[]]>(values: T, params?: Record<string, unknown>): ZodType<T[number]>;
  union<T extends readonly [ZodType<any>, ZodType<any>, ...ZodType<any>[]]>(types: T): ZodType<T[number]["_output"]>;
  array<T extends ZodType<any>>(schema: T, params?: Record<string, unknown>): ZodArray<T>;
  object<S extends Record<string, ZodType<any>>>(shape: S, params?: Record<string, unknown>): ZodObject<S>;
  coerce: {
    number(params?: Record<string, unknown>): ZodNumber;
    string(params?: Record<string, unknown>): ZodString;
    boolean(params?: Record<string, unknown>): ZodType<boolean>;
  };
}

export declare const z: ZodNamespace;
export default z;
