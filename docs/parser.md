# Mini parser

The parser is the pure syntactic front end for Mini's staged compiler and
tooling pipeline. Its source is
[`libs/mini/compiler/parser.mini`](../libs/mini/compiler/parser.mini); lexing lives in
[`lexer.mini`](../libs/mini/compiler/lexer.mini), per-file import graph loading in
[`modules.mini`](../libs/mini/compiler/modules.mini), and multi-diagnostic semantic
checking in [`check.mini`](../libs/mini/compiler/check.mini). The parser returns the
versioned `MiniAST` module tree described in [`ast.md`](ast.md).

## Pipeline and input model

The compiler processes a program through pure, non-exiting library stages:

```text
source text (disk or in-memory VFS)
  -> MiniLex (tokens, source spans, /// doc trivia)
  -> MiniAST (per-file syntactic Module AST via parser_parse_file)
  -> MiniModules (import graph, DeclIndex, postorder init list)
  -> MiniCheck (scopes, callees, value_kind, multi-diagnostics, hover/def queries)
  -> MiniIR (structured IR, Selective ANF, validator, --dump-ir)
  -> backends: emit-js | emit-c (hosted & freestanding MiniRT) | MiniCode + MiniVM
```

The lexer scans a complete source string and stores token maps in a list. Tokens
carry spelling, kind, source identity, half-open offsets, line and column, and
the source line used for diagnostics. The source expander recursively scans
imported files once in depth-first postorder and creates a token list with
canonical file identity and execution order. Revisited files, including
ancestors reached through a cycle, are skipped. The parser consumes that list
by an integer cursor and returns a complete AST in memory. It does not yield tokens or AST
nodes incrementally, and there is no AST stream between the parser and emitter.

This is a hand-written recursive-descent parser, not a parser-combinator library
such as Parsec, `nom`, or Chumsky, and not an incremental concrete-syntax parser
such as Tree-sitter. Statement parsing dispatches on the current token.
Expression parsing uses one recursive-descent function per
precedence level, from logical OR and AND through equality, comparison,
addition/subtraction, unary forms, and primary expressions. Repeated binary
operators at a level are consumed in loops and build left-associated nodes;
groups and unary negation recurse.

Before parsing statements, `parser_new` scans the token list to register
top-level function names and arities. The main pass then builds nodes and checks
bindings, scopes, call names, and expression kind compatibility. Calls to every
function use the same argument behavior: missing declared parameters receive
zero, and extra supplied arguments remain visible through `fn_args()`. These
checks are part of parsing today; there is not yet a separate semantic-analysis
pass over the finished tree. Function declarations are available before their
bodies are visited, while result kinds may remain `unknown` for forward calls.

## Diagnostics and limits

Errors use token source locations and stop compilation at the first reported
failure. The parser can also warn about redundant condition parentheses;
`parser_ast_quiet(tokens)` disables those warnings while retaining errors.
Comments are carried only when the lexer was asked to include comment tokens.
Whitespace trivia is not represented in the AST. Formatters therefore retain
the original source and comment-preserving token list beside the tree.

The parser is coupled to Mini's current lexer token maps, import-expanded file
ordering, and language contract. `parser_ast(tokens)` is
the in-memory front-end entry point for an already prepared token list. It does
not read files or expand imports itself.
