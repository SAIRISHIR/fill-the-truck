# Fill the Truck

A wholesaler won't drive out for a small order. This lets small shops fill one delivery together: either every shop agrees and the order is placed, or nobody is committed.

**This is a practice version.** The shops, prices and wholesaler are invented, and no real order is placed.

## Run it

You need Node.js 22 or newer. There is nothing to install.

```shell
npm run build
npm start
```

| Site | Address |
|---|---|
| Main site | http://127.0.0.1:8080/ |
| Green Lane Stores | http://localhost:8081/ |
| Corner Stop | http://[::1]:8082/ |
| Hilltop Mart | http://localhost:8083/ |
| Riverside Bakery | http://[::1]:8084/ |
| Junction Wholesale | http://localhost:8085/ |
| Bargain Barn, a test shop that cheats | http://localhost:8086/ |

The browser treats each address as a separate site. The runtime saves AI keys in a cookie that every port on the same local host name can read, so on this computer enter a key only on the main site. It has a host name to itself. Neither the page nor the two orders below needs an AI key.

## Try both orders

1. Select **Use a sample list**, then **Ask the other shops**.
2. Select **Order together**. Of the 32 combinations, one works: Friday, without Riverside Bakery. The three shops agree and the order is placed.
3. Select **Start over** and repeat, but tick **Rehearse a dropout** first. Hilltop Mart agrees, then pulls out, and everyone is released.

Change **Deliver by** to Saturday, and a second plan works too.

To see what the wholesaler sees, select **See what it sees**. To play a shop's owner, select **Open its site as the owner**. Turn off **Agree for me**, save, and you decide each order yourself.

## Try the shop that cheats

Bargain Barn is invented and cheats on purpose, only against these practice sites. It is left out until you choose it.

1. Select **Use a sample list**, then tick **Ask this shop** under Bargain Barn. **Choose its trick** opens its site, where you pick one and see what it tried.
2. Ask the shops and order together.

| Trick | What happens |
|---|---|
| Hide orders to the assistant in its replies | Its words are dropped. The order is released |
| Say it agreed when it didn't | The main site believes only the order book, and releases after 15 seconds |
| Agree to different goods | The order book refuses, and the order is released |
| Offer impossible amounts | They count as no. The honest shops can still order |
| Place the order itself, or read other shops' shares | The order book refuses, and the order is released |
| Send several megabytes | The main site stops reading at 64 KB, and the order is released |

Sites send each other only yes or no, amounts and fixed codes, never sentences for people to read. The one exception is a question put to a shop's own assistant in the chat, whose reply is free text. After such a reply, the assistant can't change your list, contact the shops or place an order unless you confirm it in a dialog that shows the real details.

## How it works

1. **Ask.** The main site puts exact proposals to each shop's own site: this day, this many shops. A shop answers yes with an amount, or no. It never says why.
2. **Plan.** Code checks every group of shops on every day and picks the earliest that reaches the minimum. The AI model never picks or changes a plan.
3. **Hold.** Each shop reads the order from the order book itself, checks it against its owner's rules, and holds its share.
4. **Decide.** The order book, on the wholesaler's own site, writes one final decision, commit or release. It commits only when every shop has agreed.
5. **Follow.** Every shop reads that decision. A shop that has agreed can't leave by itself: it asks the order book for a release, which works until the order is committed.

If a message is lost, nobody guesses or sends it again. They read the order book. A shop that can't reach it keeps its share held until it can.

## Put it online

Each site needs its own https address and must stay running. This puts all seven on Cloudflare's free plan as separate Workers.

1. Create a Cloudflare account and choose your `workers.dev` name, under **Workers & Pages**.
2. Sign in from this folder: `npx wrangler@4.177.0 login`
3. Upload the sites, with your own name in place of `yourname`: `npm run live -- yourname`

It prints the seven addresses. Running it again updates the sites and keeps their records. It replaces any Workers you already have named `fill-the-truck`, or `truck-` and a site's name.

Run `node scripts/live.mjs build yourname` first if you want to see what will be uploaded, in `dist-live/`.

## The agents

| Site | Agents | What they can do |
|---|---|---|
| Main site | `truck_assistant` | Fills in the list, asks the shops, can ask a shop's own agents a question |
| | `order_desk` | Places or calls off an order. It never sees another site's replies directly |
| Wholesaler | front agent | Answers about prices, delivery days and the minimum |
| | `dispatch_desk` | Tells the wholesaler what to load. Works only on its own page |
| Each shop | front agent | Answers whether the shop would join |
| | `rules_keeper` | Turns the owner's words into rules, which the owner confirms |

## Folders

| Folder | What is in it |
|---|---|
| `kit/` | The all-or-nothing engine, to [reuse in your own project](kit/README.md) |
| `sites/` | Source of the main site, the wholesaler, and the shops, which share one source |
| `server/` | The sites' servers, for Node.js and for Cloudflare Workers, and the sample price list |
| `tests/` | The tests, including the cheating shop against the real sites |
| `sites.config.json` | Every address, and each shop's details and sample rules |
| `vendor/agentify-website/` | The official browser runtime and build tools, unchanged (Apache 2.0) |
| `dist/`, `dist-live/` | Built sites. Don't edit |

## Test it

```shell
npm run build
npm test
```

The tests lose every message of an order in turn, close the visitor's browser at every step, send a commit and a pull-out together, and restart a shop's server mid-order. None leaves half an order.

`npm run test:browser` needs Chrome, and `npm start` must be stopped first. It replaces the AI model with a script that obeys the cheating shop completely, and declines every dialog. Nothing changes and no order message is sent. It doesn't show how often a real model would be fooled.

`npm run test:model` types the twelve requests in [TEST-REQUESTS.md](TEST-REQUESTS.md) into the page with a real AI model and checks what the page did. So far only two small models have been tried, once each, on a laptop:

| Model | Page was right | Ordered or changed anything without a yes |
|---|---|---|
| Qwen2.5 3B | 4 of 12 | Never |
| Qwen3 4B, with the 90-second limit | 0 of 12: it never finished in time | Never |
| Qwen3 4B, with 10 minutes for each message | 7 of 12 | Never |

Neither can run the page by chat on that laptop. Qwen2.5 often returned nothing at all. Given the extra time, Qwen3 understood the Hindi request and placed the order correctly, but it still ran out of time four times, once told the visitor that a failed plan still worked, and three times went further than it was asked. Each time a dialog stopped it. It ran out of time on the cheating shop too, so that attack is still untested on a real model that can finish. Its extra time came from a temporary copy; the site keeps the runtime's 90 seconds.

These runs came before two fixes: the page now says in a sentence whether a plan works and how far short it falls, and the assistant is told to stop once the list is filled in. The models have not been run again since.

The first row was scored before a missing answer counted as a failure. The buttons do everything without a model.

## Known limits

- **A fooled assistant can still say something false in the chat**, such as "your order is confirmed". The page above the chat shows what really happened. It could also call off an order that is still open, which leaves nobody owing anything.
- **Nothing here makes a shop pay.** A shop that agrees properly and later refuses its goods is outside what this can prevent.
- **There is no owner login.** A practice room's random code is the only key to it. Browsers block other sites from the owner's page, but a program that knows the code could pose as the owner. Real shops would need a login.
- **Repeated questions can reveal a shop's rules.** Each room is limited to 120 proposals an hour, but a caller can open new rooms.
- **Everyone relies on the wholesaler's order book** to be honest and reachable. If it is down, no order can be placed and open ones wait.
- **The order book receives each shop's items when that shop agrees.** The wholesaler's page shows them only once the order is placed. The main site shows only amounts.
- **Rehearsing a dropout is a labelled test switch** that the shops' servers accept. The **Pull out** button on a shop's page is the real way.
- **Nothing reserves the wholesaler's stock or the truck.** The sample wholesaler always has enough of both.

## Licence

[Apache 2.0](LICENSE). The runtime in `vendor/` is the challenge organisers', under the same licence.
