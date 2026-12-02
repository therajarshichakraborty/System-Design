# Week 21: Games (Tic Tac Toe, Snake and Ladder, Chess) and Splitwise

> Phase 1: Low Level Design | Block E: Machine Coding | 12 to 15 hours

## Why this week matters

Game problems test clean modeling of rules, turns, and win conditions, plus extensibility (N x N boards, new pieces, new rules). Splitwise tests domain modeling with money, split strategies, balance computation, and a real algorithm (debt simplification). Both are top 10 machine coding questions in India product company interviews.

## Learning outcomes

- Model turn based games with clean separation of board, rules, players, and game loop.
- Use Strategy for player types (human, random bot, minimax bot) and rule variants.
- Model Chess pieces with polymorphism and move validation (including check).
- Design Splitwise: groups, expenses, split strategies, balances, simplification algorithm, and its database.

## Part 1: Tic Tac Toe (N x N, K in a row)

### Design

```mermaid
classDiagram
  class Game { -board -players -turn -status -winStrategy +play(move) MoveResult }
  class Board { -n -cells +place(r,c,symbol) +isFull() +get(r,c) }
  class Player { <<interface>> +symbol +nextMove(board) Move }
  class HumanPlayer
  class RandomBot
  class MinimaxBot
  class WinStrategy { <<interface>> +isWin(board, lastMove) bool }
  class KInARow
  Game --> Board
  Game --> Player
  Game --> WinStrategy
  Player <|.. HumanPlayer
  Player <|.. RandomBot
  Player <|.. MinimaxBot
  WinStrategy <|.. KInARow
```

O(1) win check for classic 3x3 (or O(K) for K in a row): only check lines through the last move. For N x N with full rows/columns/diagonals win, keep counters per row, column, and diagonal: `rows[r] += +1 for X, -1 for O`; win when `|rows[r]| === n`.

```ts
class CounterWin implements WinStrategy {
  private rows: number[]; private cols: number[]; private diag = 0; private anti = 0;
  constructor(private n: number) { this.rows = Array(n).fill(0); this.cols = Array(n).fill(0); }
  record(r: number, c: number, delta: 1 | -1): boolean {
    this.rows[r]! += delta; this.cols[c]! += delta;
    if (r === c) this.diag += delta;
    if (r + c === this.n - 1) this.anti += delta;
    return [this.rows[r]!, this.cols[c]!, this.diag, this.anti].some(v => Math.abs(v) === this.n);
  }
}
```

Undo support: Command pattern from week 8 (each move is a command with `undo`).

## Part 2: Snake and Ladder

Key modeling points:
- `Board` maps square -> jump target (snakes and ladders are just `Jump { from, to }` objects; a snake has `to < from`).
- `Dice` interface (fair d6, multiple dice, loaded dice for tests): Strategy + dependency injection of a seeded random generator for deterministic tests.
- Rules as configurable strategies: exact roll needed to finish or not, extra turn on 6, three 6s forfeit turn.
- Validation on board creation: no cycles (ladder top on a snake head that leads back to the ladder bottom), no jump starting at the last square.

## Part 3: Chess (core move validation)

```mermaid
classDiagram
  class Piece { <<abstract>> +color +candidateMoves(board, from): Square[] }
  class King
  class Queen
  class Rook
  class Bishop
  class Knight
  class Pawn
  Piece <|-- King
  Piece <|-- Queen
  Piece <|-- Rook
  Piece <|-- Bishop
  Piece <|-- Knight
  Piece <|-- Pawn
  class Board { +at(sq) Piece? +move(m) +clone() }
  class MoveValidator { +legalMoves(board, color) Move[] +isInCheck(board, color) bool }
  class Game { -board -history: Move[] -status +play(move) }
  Game --> Board
  Game --> MoveValidator
```

Approach:
1. Each piece generates **pseudo legal** moves (sliding pieces share a helper walking directions until blocked).
2. `MoveValidator` filters out moves that leave your own king in check (apply move to a cloned board, test `isInCheck`).
3. Special moves: castling (king and rook unmoved, squares empty and not attacked), en passant (depends on last move: history needed), promotion.
4. Game status: checkmate (in check, no legal moves), stalemate (not in check, no legal moves), draw rules (50 move rule, threefold repetition: store position hashes, Zobrist hashing as a stretch).

```ts
abstract class SlidingPiece extends Piece {
  protected abstract dirs: ReadonlyArray<readonly [number, number]>;
  candidateMoves(b: Board, from: Square): Square[] {
    const out: Square[] = [];
    for (const [dr, dc] of this.dirs) {
      let r = from.r + dr, c = from.c + dc;
      while (Board.inside(r, c)) {
        const p = b.at({ r, c });
        if (!p) out.push({ r, c });
        else { if (p.color !== this.color) out.push({ r, c }); break; }
        r += dr; c += dc;
      }
    }
    return out;
  }
}
class Rook extends SlidingPiece { protected dirs = [[1,0],[-1,0],[0,1],[0,-1]] as const; }
class Bishop extends SlidingPiece { protected dirs = [[1,1],[1,-1],[-1,1],[-1,-1]] as const; }
class Queen extends SlidingPiece { protected dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]] as const; }
```

## Part 4: Splitwise

### Requirements (clarified)

- Users, groups, and non group (1:1) expenses.
- Add expense: payer(s), amount, participants, split type: equal, exact amounts, percentages, shares.
- Show balances: per user overall, per group, and "who owes whom".
- Settle up (record a payment between two users).
- Simplify debts in a group (minimize number of transactions).
- Expense edit and delete with history.
- Multi currency: out of scope (mention extension).

### Domain design

```mermaid
classDiagram
  class Expense { +id +groupId? +description +total: Money +payers: Payment[] +splits: Split[] +createdBy }
  class SplitStrategy { <<interface>> +compute(total, participants, input) Split[] }
  class EqualSplit
  class ExactSplit
  class PercentSplit
  class SharesSplit
  class BalanceService { +netBalances(groupId) Map~UserId, Money~ +pairwise(groupId) Debt[] }
  class Simplifier { +simplify(net) Debt[] }
  SplitStrategy <|.. EqualSplit
  SplitStrategy <|.. ExactSplit
  SplitStrategy <|.. PercentSplit
  SplitStrategy <|.. SharesSplit
  BalanceService --> Simplifier
```

Split computation must allocate rounding remainders deterministically (reuse `Money.allocate` from week 1): 100 split 3 ways is 34, 33, 33, never 33.33 three times.

```ts
class EqualSplit implements SplitStrategy {
  compute(total: Money, participants: UserId[]): Split[] {
    const parts = total.allocate(participants.map(() => 1));
    return participants.map((u, i) => ({ userId: u, owed: parts[i]! }));
  }
}
class PercentSplit implements SplitStrategy {
  compute(total: Money, participants: UserId[], input: { percents: number[] }): Split[] {
    const sum = input.percents.reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 100) > 1e-9) throw new DomainError('VALIDATION', 'percents must sum to 100');
    const parts = total.allocate(input.percents);
    return participants.map((u, i) => ({ userId: u, owed: parts[i]! }));
  }
}
```

### Net balance and simplification

Net balance of a user = total paid - total owed (positive = others owe them). The sum of all net balances in a group is always zero (same invariant as the ledger in week 15!).

Greedy simplification: repeatedly match the largest creditor with the largest debtor.

```ts
function simplify(net: Map<UserId, bigint>): Debt[] {
  const creditors = [...net].filter(([, v]) => v > 0n).map(([u, v]) => ({ u, v }));
  const debtors = [...net].filter(([, v]) => v < 0n).map(([u, v]) => ({ u, v: -v }));
  const byDesc = (a: { v: bigint }, b: { v: bigint }) => (b.v > a.v ? 1 : b.v < a.v ? -1 : 0);
  const out: Debt[] = [];
  creditors.sort(byDesc); debtors.sort(byDesc);
  let i = 0, j = 0;
  while (i < creditors.length && j < debtors.length) {
    const c = creditors[i]!, d = debtors[j]!;
    const x = c.v < d.v ? c.v : d.v;
    out.push({ from: d.u, to: c.u, amountMinor: x });
    c.v -= x; d.v -= x;
    if (c.v === 0n) i++;
    if (d.v === 0n) j++;
  }
  return out;
}
```

This produces at most N - 1 transactions. Finding the true minimum number of transactions is NP-hard in general (it relates to partitioning users into the maximum number of zero sum subgroups); greedy is the accepted interview answer, mention the exact version as a follow up (bitmask DP for small groups).

Use a max heap for O(N log N) if you re-sort after each step in variants.

### Database design

```sql
CREATE TABLE groups (
  id          uuid PRIMARY KEY,
  name        text NOT NULL,
  currency    char(3) NOT NULL,
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE group_members (
  group_id  uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users(id),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE expenses (
  id            uuid PRIMARY KEY,
  group_id      uuid REFERENCES groups(id),          -- NULL for 1:1 expenses
  description   text NOT NULL,
  total_minor   bigint NOT NULL CHECK (total_minor > 0),
  currency      char(3) NOT NULL,
  split_type    text NOT NULL CHECK (split_type IN ('equal','exact','percent','shares')),
  created_by    uuid NOT NULL REFERENCES users(id),
  deleted_at    timestamptz,
  version       int NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON expenses (group_id, created_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE expense_payers (
  expense_id    uuid NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id),
  paid_minor    bigint NOT NULL CHECK (paid_minor > 0),
  PRIMARY KEY (expense_id, user_id)
);

CREATE TABLE expense_splits (
  expense_id    uuid NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id),
  owed_minor    bigint NOT NULL CHECK (owed_minor >= 0),
  PRIMARY KEY (expense_id, user_id)
);
CREATE INDEX ON expense_splits (user_id);

CREATE TABLE settlements (
  id          uuid PRIMARY KEY,
  group_id    uuid REFERENCES groups(id),
  from_user   uuid NOT NULL REFERENCES users(id),
  to_user     uuid NOT NULL REFERENCES users(id),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (from_user <> to_user)
);

-- cached pairwise balances (denormalized, updated in the same transaction as expenses)
CREATE TABLE balances (
  group_id    uuid NOT NULL,                     -- use a sentinel uuid for non group
  user_a      uuid NOT NULL,
  user_b      uuid NOT NULL,
  net_minor   bigint NOT NULL,                   -- positive: b owes a
  PRIMARY KEY (group_id, user_a, user_b),
  CHECK (user_a < user_b)                        -- canonical ordering, one row per pair
);
```

Invariant per expense (enforce in app, verify in tests): sum(payers.paid) = total = sum(splits.owed).

Design decision to discuss: compute balances on the fly from expenses (always correct, slower) vs maintain the `balances` table (fast reads, must update atomically on create, edit, delete). Most real apps cache and periodically reconcile.

## Drills

1. Timed mock: Tic Tac Toe N x N in 45 minutes.
2. Timed mock: Splitwise in 75 minutes (no DB).
3. Prove the greedy simplification yields at most N - 1 transactions.

## POC: Splitwise + One Game Engine

### Requirements

- Splitwise: domain + Hono API + Postgres with the schema above; split strategies registry; balance cache updated transactionally; simplify endpoint; expense edit adjusts balances correctly (reverse old effect, apply new); property tests: random expenses and settlements keep sum of net balances at zero and cached balances equal recomputed balances.
- Pick one game (Chess recommended for challenge, Tic Tac Toe + minimax for speed): CLI play, bots, move history, undo.

### Acceptance criteria

- [ ] 100 split 3 ways gives 34/33/33 and totals always match.
- [ ] After 10,000 random operations, cached balances equal recomputed balances.
- [ ] Simplified debts settle everyone to zero (property test).
- [ ] Chess: perft test (count of legal moves to depth 3 from the start position is 8,902) passes, if you chose chess.

### Stretch goals

- Multi currency groups with conversion at expense time (store the rate used).
- Chess: Zobrist hashing for threefold repetition.

## Interview questions

1. Design Splitwise. How do you store balances and keep them correct when expenses are edited?
2. Explain your debt simplification algorithm and its complexity. Is it optimal?
3. How do you avoid rounding errors when splitting money?
4. Design Tic Tac Toe for an N x N board. How do you check wins in O(1)?
5. How do you validate chess moves, including check?

## Common mistakes

- Floats for money, rounding remainders lost.
- Balances as a single "user owes" number without counterparties.
- Game logic inside the UI or I/O loop.
- Checking all lines on every move for win detection.

## Rabbit hole

**Core**
- awesome-low-level-design, Splitwise and games: https://github.com/ashishps1/awesome-low-level-design
- Chess Programming Wiki (move generation, perft, Zobrist): https://www.chessprogramming.org/Main_Page

**Go deeper**
- Minimax and alpha beta pruning: https://en.wikipedia.org/wiki/Alpha%E2%80%93beta_pruning
- Perft results: https://www.chessprogramming.org/Perft_Results
- Splitwise's debt simplification explainer: https://blog.splitwise.com/2012/09/14/debts-made-simple/

## Done checklist

- [ ] Three timed mocks scored with the rubric
- [ ] Splitwise POC with property tests and cached balances
- [ ] One game engine with bots and undo
- [ ] Journal entry written
