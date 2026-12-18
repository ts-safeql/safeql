/*
 * Runs the LALR(1) tables Bison builds from PostgreSQL 19's gram.y, the same way Bison's yacc.c
 * skeleton does.
 *
 * Portions Copyright (c) 1996-2026, PostgreSQL Global Development Group
 * Portions Copyright (c) 1994, Regents of the University of California
 */
import { TokenError } from "./errors";
import { ACTIONS } from "./generated/actions";
import {
  YYFINAL,
  YYLAST,
  YYNTOKENS,
  YYPACT_NINF,
  YYTABLE_NINF,
  yycheck,
  yydefact,
  yydefgoto,
  yypact,
  yypgoto,
  yyr1,
  yyr2,
  yytable,
} from "./generated/tables";
import type { GrammarContext } from "./grammar";
import type { Value } from "./nodes";
import type { TokenReader } from "./token-reader";

const MAX_DEPTH = 10000;
const NO_TOKEN = -1;

export function runParser(reader: TokenReader, context: GrammarContext): void {
  const states: number[] = [0];
  const values: Value[] = [null];
  const locations: number[] = [-1];
  let top = 0;
  let state = 0;
  let lookahead = NO_TOKEN;
  let lookaheadValue: Value = null;
  let lookaheadLocation = -1;

  for (;;) {
    if (top >= MAX_DEPTH - 1) {
      throw new TokenError("memory exhausted");
    }

    if (state === YYFINAL) {
      return;
    }

    let rule = 0;
    let next = yypact[state];

    if (next !== YYPACT_NINF) {
      if (lookahead === NO_TOKEN) {
        const token = reader.next();
        lookahead = token.symbol;
        lookaheadValue = token.value;
        lookaheadLocation = reader.text.getByteOffset(token.start);
      }

      next += lookahead;

      if (next >= 0 && next <= YYLAST && yycheck[next] === lookahead) {
        const action = yytable[next];

        if (action > 0) {
          top++;
          states[top] = action;
          values[top] = lookaheadValue;
          locations[top] = lookaheadLocation;
          state = action;
          lookahead = NO_TOKEN;
          continue;
        }

        if (action === YYTABLE_NINF) {
          throw new TokenError("syntax error");
        }

        rule = -action;
      }
    }

    if (rule === 0) {
      rule = yydefact[state];

      if (rule === 0) {
        throw new TokenError("syntax error");
      }
    }

    const length = yyr2[rule];
    let location = -1;

    for (let index = top + 1 - length; index <= top; index++) {
      if (locations[index] >= 0) {
        location = locations[index];
        break;
      }
    }

    let value = values[top + 1 - length];
    const action = ACTIONS[rule];

    if (action !== undefined) {
      value = action(value, values, locations, top, location, context);
    }

    top -= length;
    const symbol = yyr1[rule] - YYNTOKENS;
    const goto = yypgoto[symbol] + states[top];

    state =
      goto >= 0 && goto <= YYLAST && yycheck[goto] === states[top]
        ? yytable[goto]
        : yydefgoto[symbol];

    top++;
    states[top] = state;
    values[top] = value;
    locations[top] = location;
  }
}
