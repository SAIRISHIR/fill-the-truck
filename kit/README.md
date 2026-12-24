# All-or-nothing agreements between websites

Several independent sites agree to one thing together, or none of them is committed. Use it for a shared order, a group booking, or a repair that needs a part, a person and a time slot. It has no dependencies, needs no AI model, and is free to reuse under Apache 2.0.

See it work in one command:

```shell
node kit/example.mjs
```

## The parts

| File | Runs on | Job |
|---|---|---|
| `order-book.mjs` | One server everyone relies on | Writes the single final decision |
| `shop-desk.mjs` | Each party's own server | Keeps its private rules, and answers yes or no |
| `agreement.js` | The visitor's browser | Opens the order, asks each party to hold, then commits or releases |
| `plan.js` | The browser | Checks every group on every day and picks one |
| `reasons.js` | Everywhere | The fixed codes sites send instead of sentences |
| `store.mjs` | Servers | Saves records in memory or files. Write the same three methods for a database |
| `lock.mjs` | Servers | Runs one change at a time on each record |

## The four rules that make it safe

1. **One place decides, once.** An order is open, committed or released, and the first decision is final.
2. **Nobody leaves alone.** A party that has agreed asks the order book for a release, and may be told it is too late.
3. **A lost reply is never guessed or sent again.** Read the order book.
4. **No sentences between sites.** They send yes or no, amounts and codes, so there is no text to carry orders to an AI assistant.

## Use it for something else

`shop-desk.mjs` holds the shop's own rules: items, days, a spending limit and a number of shops. To agree about something else, change `judge` and `rulesProblem`, and the order book's `total`. The hold, commit and release code stays the same.

Run one copy of the order book, and one of each desk. The lock is in memory, so two copies of the same one could change a record at the same moment.

It doesn't make anyone pay, prove who a site belongs to, or work while the order book is down.
