# Nudge

Voice uses GPT Live with hands-free listening, voice charts and typed-chat visualizations. Automatic frontend updates wait until an active voice session ends. Explicitly offline servers use the browser speech simulator.

Production enables the microphone, GPT Live voice conversations, and microphone settings by default. With `OPENAI_API_KEY` configured, voice uses `gpt-live-1` unless `NUDGE_LIVE_MODEL` overrides it; `NUDGE_REALTIME_MODEL` only configures the retained legacy Realtime endpoint. QA and local servers require `NUDGE_VOICE_ENABLED=on`. An explicit `NUDGE_VOICE_ENABLED=off` disables voice in every environment, hides its controls, and makes voice endpoints reject access. Native microphone permissions remain unchanged; this QA workflow targets Android Chrome.

A voice-first sales assistant. A rep asks about their accounts, out loud or typed, and Nudge answers from the analytics already computed in the database.

Every figure Nudge says about a rep's own business comes from a scoped query through one of sixteen fixed tools. The model routes the question and voices the answer; it never supplies one of those numbers. A question the database can't hold, about another company, a product or the trade in general, is answered from the web, or for the trade from the model's own knowledge when the search fails, and is marked as such rather than as their figures.

- [What a rep can ask](#what-a-rep-can-ask)
- [Getting started](#getting-started)
- [How it works](#how-it-works)
- [Development](#development)
- [Configuration](#configuration)
- [Observability](#observability)
- [Deploying](#deploying)
- [Android and iOS build and release guide](docs/mobile.md)
- [Known limitations](#known-limitations)

## What a rep can ask

### About one account

- **What to talk about:** "what should I talk to them about?" gets the opportunities across every category, the largest gross profit impact first. Asked for questions to ask on the call or actions after it, Nudge writes three of each from the same lines, carrying no figure of their own.
- **A brief:** any ask to be briefed or prepped on one account, for a visit, a meeting, a call or nothing named ("brief me on Adkins before I call them", "I'm seeing Graybar Naperville tomorrow", "prep me for my visit to Adkins"), or the **Visit brief** button under any answer about one account. One page: the last 12 months against the 12 before with sales by quarter, the items they've bought over two years against the published typical and strong figures for their type, the top whispers the briefing before a call gives (leaving out the sales statement, which the first line already says), the product groups that grew and fell most, what they've stopped buying, the open opportunity and the lines they buy none of against accounts of their type, one line to lead with and why with its selling angle and caveat, the money case once the rep has given the job's figures (the annual saving and simple payback worked out in code from the project cost, the energy spend and the expected saving they said, each marked as theirs; when they've said what the job installs and the energy spend but no saving, Nudge first asks whether to use its own estimate or search the web, keeps the answer for the conversation, and shows the range as its own unchecked estimate or as a published one with its pages and the day they were read; when two pages give different ranges it uses an official page first, then the newer, and says so), any utility incentive for the job's ZIP once the rep says to look them up, each program in the web search's words with the page it cites (when two pages give one program different amounts, it uses the utility's own or an official page first, then the newer, and says so), a comparison against the maker the customer is standardized on once the rep names one, three questions to ask, and what's still to find out for the money case (the job, its size, the energy spend, the budget and the ZIP). The customer type picks a selling angle from the sales playbook, marked as a first guess where it is one. Naming the incumbent maker ("they're standardized on Eaton, we're proposing Acuity") starts a web search with no question first, kept for the conversation: the section opens with the angle the rep's pain points call for, then up to three points where that maker is strong and three where the proposed maker can win, on the playbook's buying criteria, each a passage copied word for word from the web search's answer, with a date where the answer gives one, and the pages it cites listed under the answer. A point is kept only when its page is on that maker's own site. Before the brief is sent, the pages behind the saving range, the incentives and the comparison are read, and a passage or range is left out when its page, read in full, doesn't hold its figure; a page that can't be read keeps it. Where two pages give different figures for the same point, the section says so and uses the maker's own or an official page first, then the newer; with neither it keeps both and says to check them. An older page gives way to a newer one at least as close to the maker, and the section says which. A rival distributor they buy from is noted and not compared. Every line is written by code from the tools; the questions carry no figure. Out loud it's a short spoken version, and the page is in the chat.
- **The payback on a job:** once the rep has described a job at the account, earlier or in the same question ("they're doing a $60,000 LED retrofit and spend $25,000 a year on lighting"), "what's the payback on that?" gets the brief's money case on its own with the Visit brief button under it: the annual saving and simple payback worked out in code, each figure marked as theirs, a published estimate or Nudge's own, and any incentive an earlier brief found shown beside the payback and kept out of it. With a figure missing it names what's still needed and works nothing out, and when the saving is the only one missing it first asks where to take it from, as the brief does. With no job described, a payback question gets the trade's general answer.
- **Positioning against a maker:** "how do I position us against Eaton at Adkins?", or "how do we compete with Eaton there?" once the rep has said what the account is on, gets the brief's comparison on its own: the angle, where that maker is strong and where the proposed maker can win, with the same checks and pages as the brief, and a comparison an earlier brief found is used again with no new search. With no maker named it asks which one they're on, and a rival distributor is noted and not compared. "How should I position it" about a product line stays the recommendation.
- **The numbers:** revenue, margin, orders and average order value, and how each moved year over year and month over month, every figure labelled with the dates it covers.
- **Any period:** a named month, a range, a quarter, a half, year to date or the last few months, summed by calendar month from the invoice ledger. Several windows named at once, "the last month/quarter/six months/ytd/year/two years", are answered side by side, each with its dates: an account's sales, or one item's orders and units.
- **What they buy:** their top lines by sales, units or order count, what they've stopped buying, items gone quiet past their own reorder point, which product groups they buy, and which they buy nothing in, with how many accounts of the same type do and what it would be worth.
- **Pricing:** the split across normal, agreement and override pricing, where they sit against their peers, and their profitability.
- **Returns, one invoice, or when they last bought something.**
- **Open quotes,** where the distributor sends a quotes feed.
- **A scorecard:** the last 12 months against the 12 before on every measure at once, the last 24 months as totals, or two or three accounts side by side with a pick when asked.
- **Two or three accounts in one question:** "last month sales for Williams and Hollis", "which of them dropped", "both customers". Each account gets its own answer to what was asked, the measure and the period, one after the other. "Both" or "those two" means the last two accounts answered. A plain "compare A and B", or one across several of the card's measures, gets the side-by-side card.

A follow-up keeps the account and the topic, so "what about their returns?" after a briefing stays on the same customer.

Asked for more in any words ("more", "give me more information", "what else should I know", "go deeper", "list the others", "what else have you got"), typed or out loud, Nudge answers with two views of the account it hasn't given yet in this conversation and offers the next ones, and once their figures are used up it offers what's published about them. A question asked again, in the same words or others, gets its answer again.

A question, typed or spoken, is routed knowing the conversation so far: the last six turns as code recorded them, each the question asked and the kind of answer it got, and what each account has already been covered with. So "and Hollis?" after "what has Williams Collective stopped buying" asks the same of Hollis, and "same for Hollis" after a briefing briefs Hollis, while a question that says what it wants is routed on its own words. The answer writer gets the same record, without any line holding a figure, plus a short note of what the rep is working on. A small model rewrites that note every few turns after the answer has gone, and code takes out any sentence of it holding a figure. The router never sees the note, because in testing it steered follow-ups towards what it said the rep wanted. Spoken turns join the same record, so "and Hollis?" works out loud too, and a typed question after a spoken one sees it.

### Across the whole book

Asked with no account named, Nudge answers across every account the rep holds, in twenty-three views and two reads of its own:

- **whether the book is growing or shrinking:** the last 12 months against the 12 before in total, then the product groups and the items that moved it most, off the invoice ledger
- **the best sellers:** the largest products across the book, and with the windows named beside them ("the last month/quarter/six months/ytd/year/two years"), the units of each over every window
- which accounts are declining, and where the opportunity is
- the largest opportunities in one product group, from their wallet share whispers, by gross profit
- **a plan for the week:** the rep's goal asked first (increase revenue, improve operational costs, recover price, reverse trends, look for new issues, or everything), then the largest whispers of that kind across the book by gross profit, five at a time
- how the book splits by customer type
- which accounts are growing the most year on year, across the book or within one customer type
- who leads a product group, and what a group sells across the book
- which accounts are assigned
- the largest accounts with the change beside each, over any span from a day to two years, and the largest products
- the largest accounts by gross profit in the last 12 months, with their margin, sales and last year's gross profit beside each
- the smallest accounts by sales in the last 12 months, counting only those that bought in that time, as many as were asked for ("my three lowest accounts")
- which accounts stopped buying altogether, and which stopped buying a product group they used to buy regularly
- which return the most, which grew at a lower margin, and which sell less on more orders
- which buy one product group and nothing in another
- which placed exactly one order in two years
- which had sales between two amounts, such as over $0 and under $1
- the open quotes, largest first, with the value, the day quoted and the days open
- **who to call first:** accounts that turn up on several of falling sales, a stopped product group, open opportunity and open quotes, with how many of those signals each one carries

A question that asks several things about one account, "what are their largest product groups? most popular items?", is answered in one reply, up to three parts, each under its own heading. A part that searches the web, writes a recommendation or asks across the whole book is offered for the next turn instead, since its follow-up carries no view to answer it by.

Two days written in the question, 1 April 2025 to 31 March 2026 for one, are the days the largest accounts, the accounts with no sales, the accounts with one order and the sales between two amounts are read for. Any other list says first that it covers its own period.

### Beyond their own figures

- **Published facts** about a company or a manufacturer's product, with a source on every claim: a specification, the installation documents, a product family, a comparison of two products.
- **Trade knowledge:** what a kind of business runs, what a system typically pays back, how a kind of product is sold. Answered from the web and marked as web research, with the site beside each claim, or from the model where a search finds nothing and marked as general industry knowledge.
- **Questions about the work:** selling method, handling a price objection, a kind of customer. Answered from general knowledge and marked as such.
- **Sums on figures the rep gives:** a change, a margin, a weighted margin, a reorder point. Worked in code with the formula shown, never by a model.

Politics, sport, recipes, personal advice and the like are declined.

### Calendar follow-ups

Ask Nudge to schedule a follow-up after a briefing. It prepares an editable personal calendar block. **Calendar options** lets you choose Outlook on the web, Google Calendar, or a calendar file for Outlook desktop and other apps. Save the draft in your calendar. See [docs/calendar.md](docs/calendar.md).

### On screen

Typed answers stay text-only unless the rep asks for a chart, apart from a visit brief, which shows as a card with charts beside their sections: sales by quarter as a sparkline; the items they've bought over two years set against the typical and strong figures for their type, their own point marked; a waterfall from sales in the 12 months before to the last 12 months, one step per product group that grew or fell and an **Everything else** step worked out in code, with a note saying what it holds (the groups not shown, purchases with no group, and any difference between the group figures and the sales total, which come from separate tables); and the lines they don't buy. Without the account's two sales figures, What changed shows the groups that grew and fell side by side. A waterfall, strip or sparkline keeps its own kind when asked for a bar, line or pie. Every chart has a tooltip on hover and keyboard focus. After a supported answer, ask **Chart that** or **Show me that as a graph** for a separate chart reply using that answer's exact scoped tool results. A question that explicitly asks for a chart, such as **Show monthly sales for Williams Collective as a chart**, returns the chart directly. Monthly and quarterly sales use line charts; product/group rankings, supported whole-book lists, and account sales comparisons use bars. Charts retain the tool's exact values, units, period, coverage date, and source. Open **View chart data** for an accessible table of the exact plotted values. Saved conversations retain their charts and chart context under the same access scope. A new topic clears the previous chart context.

**Graph yearly sales** or **Graph annual sales** uses calendar-year totals from the dated invoice ledger, with one bar per year. Without named years, it shows the latest year in the available data and the year before; explicit years are honored. Incomplete years are labeled YTD through the exact available date. Comparisons and growth requests use matching YTD dates when the latest year is incomplete. Missing full-year coverage is explained rather than replaced with a rolling annual total; a monthly chart is offered when fewer than two years can be verified. **Graph sales over the last year** instead shows the latest twelve complete calendar months as a monthly trend. Existing annual-summary text requests retain their rolling annual figures.

Explicit **pie chart**, **bar chart** and **line chart** requests select the presentation of the scoped figures; **Make it a pie chart** reuses the previous chart's exact data. Pie slices show shares of the displayed total, with exact values and percentages in a legend; zero values stay in the legend and data table. Negative values, percentage/change measures and incomplete calendar-year comparisons cannot become pies. Unsupported chart types or unsuitable conversions are explained before showing the available alternative. Monthly trends remain line charts by default. Saved chart context retains the selected type.

An explicit request still gets no chart for a lone value, missing comparable metrics, duplicate labels, unsupported views, or gaps within a time series. All-zero series can use line or bar charts; a pie requires a positive total. Nudge explains unsupported views, opportunity charts, process diagrams and requests for multiple separate charts. Rankings show at most ten rows and label partial results. Stopped-buying product charts use sales in the original purchase period. Research, general advice, and briefings without a supported structured comparison stay as text. Word and PDF exports include displayed charts with their exact data, periods, units, sources and partial-result labels. Text exports include the chart data; a chart is never inferred from model-written prose.

Typed questions use an authenticated WebSocket at `/api/message/socket`. The server pushes progress as it understands the question, finds the account, reads the data, searches published sources, writes and checks the answer. Checked briefing sentences appear during model generation; unfinished numbers and sentences that fail grounding are held back. Answers built directly from data are revealed once checked. The final response supplies the saved text, date, sources and actions, replacing any partial wording, and is shown whole as soon as it arrives. A briefing's draft appears word by word, or all at once where the device asks for reduced motion. Where the socket cannot open at all, as behind a proxy that won't carry a WebSocket, the question goes over `POST /api/message` instead, without the progress or the draft. A connection that drops once the question was sent reports an error without resending it, since the server may already be answering. At most 100 sockets are open at once and 8 from one address, counted before sign-in; starting a new conversation or opening history stops updates from the old connection.

The empty state offers questions built from the rep's own territory and recent questions. Every answer has **Copy** (with its data date and sources), and a thumbs up or down, where a thumbs down asks why from a fixed list. When Nudge needs to know which account, the choices come as buttons.

Chartable answers also have **Visualize**, which expands the chart beneath that specific answer using its saved approved data, even after later questions. **Hide visual** collapses it and excludes it from exports. Reopened conversations retain chart availability and start optional charts collapsed. Older answers without saved chart data have no Visualize action; explicitly requested charts stay visible. Typed **Visualize that for me** or **Show me a visual of that** also requests a chart. On servers where voice is enabled, direct spoken chart requests, **Visualize that for me**, and accepting Nudge's visual offer display the exact scoped chart in the conversation. The existing voice account/period corrections, retries, concise sparse-month summaries and declines remain supported. Chart actions do not enable voice on a server where it is disabled.

While scrolled up, **Scroll to bottom** returns to the latest message. Successful download notices dismiss automatically after six seconds; errors remain visible.

While a typed answer is being written, the send button becomes **Stop answer**. A stopped answer keeps what Nudge had written by then, is marked Stopped, and is saved that way. The latest typed question can be edited in place (Escape or **Cancel** leaves it as it was): **Send** replaces that question and its answer, and the new answer is worked out from the conversation as it stood before the old one. The replaced pair stays in `Nudge_ConversationMessages` but is no longer shown. Putting the app in the background mid-answer doesn't stop it; the server finishes the answer and it's there on return. Stop and Edit are for typed questions only. Out loud, the rep talks over an answer to stop it.

While typing a question, use **@** to find an account by name or account number in your current distributor. Suggestions only open after an **@**. Select with the mouse, Tab, Enter, or the arrow keys followed by Enter. The selected account appears beneath the question with its account number. You can select multiple accounts for a comparison, remove a selection, or edit its name to return to ordinary text. The server checks every selected account against your current access. Suggestions are disabled during a live voice session, where typed questions keep their existing voice behavior.

The sidebar holds **Accounts**, every account the rep holds, searchable by name or number, each opening onto Brief me, Revenue, Orders and Margin; **Conversations**, to reopen a past thread; **Display**, for light, dark or following the device and text from 87.5% to 137.5%; and **Save**, which downloads the conversation as a PDF, a Word document or a text file with every answer's date and sources. Asking in words ("export this chat as a PDF") does the same. People from an allowed email domain can switch to another distributor from the foot of the sidebar.

### Out loud

Where voice is enabled, by default in production or with `NUDGE_VOICE_ENABLED=on` elsewhere. Press the microphone and talk. Nudge answers out loud and the answer appears on screen as it speaks. Nudge replies once it has the words, so a cough or a noise starts nothing, and talking over it or tapping the voice strip interrupts it. **Mute** stops it hearing the room without ending the session, and **Stop** ends it. Hands-free is the default; **Push to talk**, chosen under **Microphone** in the sidebar and saved on the device, records only while the microphone button is held (or Space or Enter on a keyboard), and sends on release. Sources appear on screen and are never read out.

Open **Microphone** at the foot of the sidebar to choose an input. **Find microphones** requests permission and refreshes device names, then releases the microphone. Nudge remembers the choice on that device; if it disappears, live voice falls back to the system default with a notice. Stop voice before changing inputs. While live voice is running, the panel shows the actual microphone and its input level. The level meter uses the existing voice stream and makes no additional recording. The offline speech simulator continues to use the browser's speech input.

Clarification choices are numbered buttons in both typed chat and live voice whenever the server has a concrete set of options. Tap a choice or reply with “option 1”, “option two”, or “the second one”. A unique account type such as “pick contractor” also works when it distinguishes the offered accounts. The selection resumes the original question; an out-of-range number asks again, and superseded buttons are disabled. With no concrete choices, Nudge still asks an open question rather than inventing options.

## Getting started

Everything in this section runs with no API key, no database and no network. The API answers from fixtures held in the repo and voice falls back to a simulator, so you can go from a clone to a spoken answer before anyone issues you a credential.

### What you need

- **Node 22.23.4 or newer.** That's the 21 October 2026 security release. Before it the floor was 22.22.2, which jsdom 30 asks for: on an older 22 the web specs that render the interface can't start. `better-sqlite3` needs 22, the Dockerfile and CI run the latest 22 (the image is built with `--pull` so it gets it), and `pnpm --filter @nudge/api start` and `reference-data` use `--env-file-if-exists`, which arrived in 22.9.
- **pnpm 10.** The repo pins `pnpm@10.11.0` in `packageManager`, so `corepack enable` is enough to get the right one.
- **Chrome or Edge**, if you want to talk to it rather than type. The offline simulator listens through the browser's own `SpeechRecognition`, which Firefox and Safari don't implement. It falls back to type-only there, and everything else works in any browser.

### 1. Clone and install

```bash
git clone https://github.com/idea4industry-com/nudge.git
cd nudge
corepack enable
pnpm install
```

Install prints `Ignored build scripts: better-sqlite3`. That's deliberate. It ships a prebuilt binary for every platform and has no install script of its own, so letting pnpm build it makes it compile from source and fail wherever there's no compiler.

### 2. Make a .env

```bash
cp .env.example .env
```

On Windows that's `copy .env.example .env`.

**You don't need to edit it to get started.** With no `OPENAI_API_KEY` and no `NUDGE_SQL_*` values, the API serves fixtures and voice runs the simulator. That's only allowed because the file sets `NUDGE_OFFLINE=1`: without it the API refuses to start unless it has a model key and all four database settings, so a server that loses its settings fails loudly and never answers real reps about the demo book. [Configuration](#configuration) says what each group turns on when you're ready for more.

### 3. Start it

Two terminals:

```bash
pnpm dev:api        # API on :4000
pnpm dev:web        # web on :3500, proxying /api to :4000
```

Read the API's opening lines. They name the data provider it chose, and warn `DEMO LOGINS ON (priya, marcus, dana)` when it's offering the offline logins. **That warning goes to stderr**, so if you've redirected stdout to a file you won't see it there.

`dev:web` serves on your network as well as on localhost, so a phone on the same network can reach it.

### 4. Sign in

Open <http://localhost:3500>.

**The form asks for an Email, but the offline logins aren't email addresses.** Type the username on its own, with no domain after it:

| Field on the form | What to type |
| ----------------- | ------------ |
| Email             | `priya`      |
| Password          | `nudge`      |

The field is labelled Email because on a real deployment it is one: reps sign in with the same address they use for Data Whispers. The password is `nudge` unless `NUDGE_DEV_PASSWORD` sets another.

There are three offline logins, because what a rep may see is half the product:

| Type this in Email | Role            | Accounts                             | What they can't see                               |
| ------------------ | --------------- | ------------------------------------ | ------------------------------------------------- |
| `priya`            | field sales     | Williams Collective, Hollis Partners | no Pricing feed, so margin talk never reaches her |
| `marcus`           | account manager | Williams Collective, Hollis Partners | nothing withheld                                  |
| `dana`             | sales leader    | those two plus Singleton Company     | nothing withheld                                  |

The quickest way to see the feed gate work is to ask the same question twice. `What is the margin on Williams Collective?` tells `priya` there's nothing on that account for it, and gives `marcus` the margin. **A category a rep isn't entitled to reads as absent rather than as withheld**, so the answer never tells her what she's being kept from.

### 5. Ask it something, on screen

Type:

```
What should I talk to Williams Collective about?
```

You should get a block of figures, then a short framing paragraph under it. The two are rendered differently on purpose: the figures came from a tool and the framing is the model's. The welcome chip **Brief me on Williams Collective before my meeting** gives the visit brief instead, one page with charts beside its sections.

Then ask a follow-up with no account in it:

```
What about their returns?
```

It stays on Williams Collective.

Five more worth trying, because they show the edges:

- `How do I bake a cake?` is declined.
- `I'm calling on Kestrel Electrical next, what have you got?` names a company that isn't one of the rep's accounts, so Nudge first asks whether to look it up on the web, offering any of the rep's accounts it might be a mistyping of, and on a yes the answer says it isn't theirs before a call plan built from its published pages. A colleague's account gets the same reply, and nothing of the business's is read for it.
- `How should I handle a buyer who says our price is too high?` is answered from general knowledge, marked as such.
- `Which of my accounts are declining?` goes to the whole book instead of one account.
- `What should I know?` with no account in play asks which customer you mean rather than guessing one.

### 6. Ask it something out loud

For local or QA use, set `NUDGE_VOICE_ENABLED=on` in `.env` and restart the API. Production enables the microphone by default unless the flag is explicitly off. Then press it, at the bottom left. The browser asks for microphone permission the first time.

**Localhost counts as a secure context**, so this works over plain HTTP on your own machine. It won't work over HTTP on any other hostname: browsers refuse microphone access without HTTPS, which is why a deployed instance needs a certificate.

A voice strip appears above the composer, with a small meter that moves differently for listening, speaking and working. With no `OPENAI_API_KEY` set it carries an **offline simulator** badge, which tells you the browser is doing the listening and the speaking rather than OpenAI.

- Press **Speak** and say `brief me on Williams Collective`. Your words appear as a provisional line while you're still talking.
- Or type the utterance and press Enter, which sends it down the same voice path without the microphone. That's the one to use on a machine with no working audio input.

Your spoken lines are marked **Said** and Nudge's are marked **Spoken**. **The round trip is complete when one of each is in the transcript.** That exercises the whole path: session mint, speech in, routing, a scoped tool call, the grounding check, speech out.

### If something didn't work

| What you see                                         | What it means                                                                                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EADDRINUSE` on 4000                                 | something else holds the port; set `API_PORT` and set `server.proxy` in `packages/web/vite.config.ts` to match                                    |
| The sign-in refused `priya@something`                | the offline logins are usernames, not addresses; type `priya` on its own                                                                          |
| The sign-in refused a plain `priya` too              | the API is pointed at a real user table and `NUDGE_DEV_PASSWORD` is blank, so the offline logins aren't offered; check the boot warning on stderr |
| It says your details are right but nothing is loaded | not a password problem: none of that person's accounts sit at a distributor whose data is loaded                                                  |
| You're signed out every time the API reloads         | `NUDGE_AUTH_SECRET` is unset, so the signing key is generated at each boot and `dev:api` restarts on every save; set it to stop that              |
| Sign-in answers "too many attempts"                  | five failures on one account from one address in 15 minutes; it clears on its own                                                                 |
| The mic button does nothing                          | permission was refused; the browser only asks once, so clear it in site settings                                                                  |
| The voice strip never leaves `listening`             | no `SpeechRecognition` in this browser; type the utterance and press Enter instead                                                                |
| Answers mention accounts you didn't expect           | you're signed in as `dana`, who holds three                                                                                                       |

## How it works

### The pipeline

```
POST /api/message
  -> classify        route the question, and pull the entities out of it
  -> merge state     inherit the active account and topic from the session
  -> resolve entity  customer name to cust_id, scoped to the accounts this user may see
  -> permission gate
  -> approved tool   one of the sixteen below, never model-written SQL
  -> feed strip      a category the user's feeds disallow never leaves the router
  -> answer          re-voice the framing, quote every figure verbatim
  -> validate        every number in the answer has to trace back to the tool result
```

Models route the question and write the words around the figures. Where the classifier would have declined a question, asked which account with none in play, or read it as the whole book with nothing in the words naming the book, one small model call decides between their accounts, their work and off topic, with the last few questions for context. Some answers ask a model to write around figures a tool already served: a pick between accounts, questions for a call, which of an account's missing product lines to recommend. Research and trade answers make their own searched calls. Every few typed turns, after the answer has gone, one more small call rewrites the note of what the rep is working on. No figure comes from any of them.

The taxonomy is the database's own: `whisp_typ` gives the categories (Revenue, Operations, Pricing, Trending, Monthly, Briefing, Inventory, Quotes) and each whisper belongs to a channel catalogued in `WhisperChanIndx`. A briefing's whispers are chosen by the precomputed ranking rather than an invented priority, and a typed one is then grouped under report sections.

**Quotes are a feed the distributor sends,** not something the analytics compute, so only a distributor that sends one has any. They arrive on channel 200 as one sentence per quote, and are read from the rep's words in code. One account's open quotes are its quote lines, largest first; across the book they're a ranked list; and the call-first list weighs them as a fourth signal. A quote's margin stays out of the opportunity behind an account, which remains what the analytics found.

### The tools

| Tool                         | Answers                                                                                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GetCustomerBriefing`        | the opportunities across every category, the largest gross profit first; asked for questions to ask on a call and actions after it, the same lines with three of each written from them, carrying no figure of their own |
| `GetWhispersByCategory`      | the opportunities in one category                                                                                                                                                                                        |
| `GetRevenueSummary`          | the hard numbers, narrowed by focus                                                                                                                                                                                      |
| `GetCustomerTrend`           | year-over-year and month-over-month movement, each change with its percentage, every figure labelled with its dates, and the working written out                                                                         |
| `GetCustomerItems`           | line items ranked by sales, units or order count, from the top, from the bottom, or as what they've stopped buying with the dates the earlier sales cover, beside their own reorder point items quiet for 60 days        |
| `GetInvoiceOrSkuHistory`     | one invoice, or when an account last bought something                                                                                                                                                                    |
| `GetCustomerReturns`         | how many returns and what they were worth                                                                                                                                                                                |
| `GetOpportunityTotal`        | what the wallet share opportunities add up to, one per product line                                                                                                                                                      |
| `GetCustomerProductGroups`   | which groups they buy, and which they buy nothing in, each gap with how many accounts of the same type bought it over two years and what it would be worth at their share                                                |
| `GetProductGroupPerformance` | performance by product group: the largest, the growing, the falling, the concentration                                                                                                                                   |
| `GetPriceMethodMix`          | the split across normal, agreement and override pricing                                                                                                                                                                  |
| `GetPeriodSales`             | sales over a time period, summed by calendar month from the invoice ledger                                                                                                                                               |
| `GetPricingRisk`             | where an account is priced against the peer cohort                                                                                                                                                                       |
| `GetFrequentItems`           | what they buy often, and how the buying is spread                                                                                                                                                                        |
| `GetPortfolio`               | the whole book, never one account, in the twenty-three views above                                                                                                                                                       |
| `GetAccountScorecard`        | one account's last 12 months against the 12 before on every measure at once, or the last 24 months as totals, or two or three accounts side by side, with a pick or one action when asked                                |

`GetOpportunityTotal` exists because the model is forbidden from adding figures. The sum happens in code and arrives as a fact like any other.

`GetPortfolio` answers a question with no account in it. Two of its views, fewer sales on more orders and one order in two years, read every account's orders for the whole distributor at once, taking about six seconds at the largest, and hold the result for an hour. The largest accounts over any span, and the lists read for two days the rep wrote, are read off the ledger for the whole distributor in one to three seconds and held an hour the same way, and the answer always says which days it covered.

`GetAccountScorecard` lays out a comparison of named accounts, or three or more measures of one account, as one card. The model writes only the pick, in words; every figure in it is the card's own.

`GetPeriodSales` reads twelve calendar months from `MainSlsHist`, the newest being the last month the data covers in full, and answers a named month, a range, a quarter, a half, year to date or a count of months from them, naming the months it used. The monthly columns the analytics publish aren't used here: they're trailing thirty day windows counted back from where the data ends, so a month named over one of them would carry part of the month before. A year goes to the annual rollup instead. The reading of the period is in code rather than left to the model, so it's the same answer every time.

A full typed briefing uses one model call to place each selected warehouse record under a report section. Each item carries exactly one source-record ID, and code renders the headings. A missing or repeated ID, a number not found in that record, or a number dropped from it causes a fallback to the original records grouped under headings. The existing final checks still run. These checks do not prove that every nonnumeric claim is semantically faithful; an answer review or evaluation is still needed for that. Structured briefings are held until the completed report is checked, while focused answers can still stream drafts. `NUDGE_BRIEFING_SECTIONS=off` gives the briefing that follows the precomputed ranking instead.

### Answers that come from the web

A question the database can't hold, about a company or a manufacturer's product, is answered from the web. **This is a second grounding regime and the two are never blended:** a research claim carries its source or it isn't made (the search gives no publication date, so none is shown; the time it was fetched decides when it is too old to use), and no figure from the database is ever attributed to a source.

Broad company and people research groups the reportable findings under headings with a separate model call. That call assigns IDs only; code keeps the original claims and their source links, rejects invalid or incomplete groupings, and falls back to deterministic grouping if the model fails. Specific questions remain focused and do not get an extra report-organizing call. The grouping check does not independently verify that a source supports a claim.

What a source may be quoted for depends on what kind of source it is. A technical claim, a rating or a certification comes first from the manufacturer's own documentation or a standards body. Failing those, a distributor's listing or a trade publication may carry it, said as second hand with a line to check it against the datasheet. A marketplace listing on Amazon, eBay, Alibaba or Walmart is written by whoever sells there, so it can say what's on offer but never backs a rating, and a page on a host anyone can publish on, such as Google Sites, SharePoint or a site builder, counts as nobody's own. News, company background and who works where are open. A distributor page doesn't override current manufacturer documentation, and a forum post can raise a question but not settle one.

Asked to research one of the rep's own accounts and then recommend what to sell them, one answer carries both regimes in three labelled parts that never share a line: the public findings with their sources, the account's own product lines with their figures, and up to three of those lines chosen by the model as its inference, each tied to a finding in words and carrying no figure of its own. A line the model names that the account's list doesn't hold is dropped.

A product question usually wants one specification line, but three shapes want more, and they're read from the rep's words:

- **Installation instructions, a manual or a datasheet.** Each of the maker's own documents, linked under its own title, plus the installation points it states.
- **The product family and its lead products.** The family as the maker names it, and up to six products in it.
- **A comparison of two products.** Point by point, with one cited line for each product on each point and no winner declared.

Asked how to sell a part, why customers buy it or how it works in practice, the answer adds a selling half beside the maker's facts, marked as general trade knowledge. A message listing two or more parts by catalog number is answered part by part in one answer, every source kept. The product a lookup was about is held for the next turn, so "show me the installation instructions" straight after "what is a Siemens Q120" is about the Q120. A model or part number in the words makes it a product lookup.

Sources reach the screen as a pill with the link behind it and are never read out loud. The model never browses freely: it asks for a search, and the fetching, the ranking and the tiering happen in code. Where SQL Server is configured, findings are stored, and the same question about the same subject is answered from them before anything is searched again.

Research is off unless `NUDGE_RESEARCH=on` and a model key is set. Otherwise the answer says it can't look that up.

#### General trade knowledge

A question about a kind of business rather than a named one, what a plant of that sort runs or what a system typically pays back, has nothing in the database to answer it and no one company to look up. It's answered from the web and marked **General industry knowledge**, with the pages it read listed under it.

**It is not research, and the rules are different on purpose.** Research binds every claim to a source and ranks sources by what they may be quoted for, because the risk there is misquoting a datasheet to a customer. A trade answer is synthesis: the model reads several pages and writes one answer in its own words. The pill says these aren't their figures and the links say where the words came from. The search is always made rather than offered, and the answer comes back as prose rather than JSON, which is what keeps its citations.

A question about selling a kind of product follows the product selling framework in `SELLING_FRAME` (`packages/shared/src/contracts/industry.ts`): the answer first, then why it matters commercially, then what to do, with questions a salesperson could genuinely say. A rep describing what a customer buys and asking what they're missing gets five named parts: missing categories, suggested products, questions to ask, positioning and a next action.

Trade answers ride the research switch, are held for a day, and `NUDGE_TRADE_SEARCH=off` puts them back on the model's own knowledge alone.

### Voice

```
POST /api/realtime/session    mint a session, an ephemeral key or an offline descriptor
POST /api/realtime/tool-call  run one approved tool under the caller's scope
```

The browser holds the audio; the backend holds the key, the approved tools and the permission scope. A model function call becomes a scoped tool call, so the model can only voice figures a scoped tool returned and never holds a restricted number.

**Voice answers through the same pipeline as typing, and there is no other spoken executor.** The realtime model's choice of tool stands in for the classifier, and the typed pipeline answers it with the rep's own words, so every rule read from the words (periods and single days, a misheard account named whole, a company or another account named in place of the one in play, a company outside the book asked about before the web and then profiled and planned for, a misspelt account offered back before anything is searched, which account a reply picks, follow-ups) applies out loud as well. That includes putting a misread route right: when what the rep said shows the tool was the wrong pick ("brief me on" one of their accounts sent to a published lookup, "what is the revenue for X" sent to the opportunity whispers), the words win as they do typed, and with no transcript of the rep the tool's pick stands. One more tool, `AskNudge`, takes anything no other tool covers, such as what Data Whispers is, a sum or a work question, and runs the full typed pipeline on it, classifier included.

What differs out loud is deliberate: the realtime model picks the tool where typed uses the classifier, a briefing is read from a template rather than written by a model, a clarification names fewer accounts, and the realtime model speaks its own words over the answer, held to the figures it was served by the grounding check. Two checks are voice only, because they guard what the spoken model wrote: a research subject the rep never said is asked back, and their figures chosen in the words look nothing up.

With `OPENAI_API_KEY` set the web app connects to OpenAI over WebRTC. Without a key it runs an offline simulator on browser speech and the same tool-call round trip. The session is an explicit state machine in `packages/shared/src/realtime/session-machine.ts` covering listening, barge-in, tool calls, clarification, reconnecting and the fallback to text. A connection that drops is reconnected once, keeping Mute as it was and sending a line typed during the gap once it's back, though the new session starts without what was said before it. A second drop within thirty seconds, or a reconnect that fails, falls back to text. The server holds open sessions in memory, so a restart or a deploy mid-call forgets them while the browser's call to the model goes on. Each spoken line and lookup sends the conversation on screen, and a server that no longer knows the session takes that conversation back only when it belongs to the signed-in rep at that distributor; if it doesn't, the call goes on answering, and nothing it says is saved.

Each line the realtime model speaks is checked against the figures served that turn, once a tool has served any in the session, and any figure it said that wasn't served is logged. `pnpm --filter @nudge/api report:spoken` reports the rate.

### Data

`SqlDataProvider` reads the answer layer with fixed parameterised SELECTs. No writes, no model-generated SQL. Set the `NUDGE_SQL_*` variables to switch it on; with them unset everything runs against the in-repo fixtures.

**The database is multi-tenant:** it holds many distributors, and customer names aren't unique across them, so an unscoped query would answer a rep with another company's account and look like it worked. Every read of their business data goes through one `scoped()` helper in `sql-data.provider.ts` that binds an entity id, and that id is carried in the signed session token, so what a request reads and what the caller may see can't drift apart. Sign-in's own reads of the user and territory tables, under `packages/api/src/auth/`, are separate and happen before there is a session.

Nudge writes to seven tables of its own, all prefixed `Nudge_`: conversation threads, messages and message parts, the interaction log, research findings, answer feedback and voice sessions. The DDL is in `packages/api/sql`, run by hand rather than by the app. In application code `packages/api/src/data/app-table-names.ts` is the only file that spells the names out; the DDL and its README carry them as well.

### Signing in and access

Nudge holds no credentials of its own. `POST /api/auth/sign-in` checks the username and password against the existing user table and returns a signed token that lasts a week. Sign-in only reads that table; a password reset, below, is the one thing that writes to it.

Three shapes live in that password column and sign-in handles all three. Most rows are Argon2 hashes in Django's format, where the algorithm prefix stands in for the leading `$` of the standard string. Some rows hold the shared initial password in the clear, and those are accepted, because refusing them would lock out most reps with real territories. Rows holding an empty string are refused whatever is typed.

**The distributor comes from the person, not from the instance.** Sign-in reads which distributors they hold accounts at, offers only those with the answer layer loaded, and picks one: `NUDGE_SQL_ENTITY` where it's among them, otherwise their largest. A rep who holds accounts at no loaded distributor is told exactly that, rather than that their password was wrong, and only once the password has been accepted, so it tells a stranger nothing.

The token says who is asking and which distributor they're looking at, and nothing more. The accounts a rep may see, the categories they may hear and whether their user record is still active are read on every request and cached for five minutes, so a change to any of them takes effect without anyone signing in again. Conversation state is held per person and per distributor, and a change to what someone may see drops anything held back from an earlier answer rather than reading it out on the next "more".

Sign-in is throttled: five failures on one account from one address in 15 minutes, or twenty different accounts failing from one address, answers 429 until the window passes. An attempt counts from the moment it arrives, so a burst sent at once is held to the same limits, and no more than eight passwords are checked at once across everyone. The lock is per account and address, so someone guessing at a rep's name locks themselves out rather than the rep.

Conversation state is let go after 12 hours idle, or beyond 20,000 held, and a thread takes it back from its latest answer when it's next used.

**Forgot password?** opens an email dialog on the login page. `POST /api/auth/forgot-password` reads an active `MainUsers` record and sends the configured SendGrid dynamic template with fields `user` and `reset_url`. After submission the dialog closes, a generic inbox confirmation appears and the user stays on the login page. Unknown/inactive emails receive the same confirmation without sending a message. Configure server-only `SENDGRID_API_KEY`, `NUDGE_PASSWORD_RESET_TEMPLATE_ID`, `NUDGE_PUBLIC_URL` (the public HTTPS web origin; HTTP loopback is allowed locally), a stable `NUDGE_AUTH_SECRET`, and optionally `NUDGE_EMAIL_FROM` (default `noreply.datawhispers@idea4industry.com`). The template and authenticated sender must belong to the key's account/subuser. [Template code and setup instructions](docs/email/README.md) are included. The [SendGrid Mail Send API](https://www.twilio.com/docs/sendgrid/api-reference/mail-send/mail-send) returns HTTP 202 for acceptance, which does not prove inbox delivery. Click tracking is disabled for these messages. Missing configuration or lookup/provider failures return a retryable 503 without logging credentials or email contents.

The email opens `/reset-password#token=...`. Nudge signs each link for 15 minutes, binding it to the user, current stored password and configured origin. The fragment keeps the token out of HTTP access URLs and referrers; the form submits it only in POST bodies. Opening a link checks it without changing a password. `POST /api/auth/reset-password` accepts a matching new password with at least six characters, stores a Django-compatible Argon2 hash and sets `is_pass_changed`. The minimum matches DataWhispers' sign-in form; its reset form has no length enforcement, and its strength meter is only advice. Nudge imposes no separate maximum password length; the API's existing request-body limit still applies. A conditional update against the previous stored credential permits only one concurrent redemption and invalidates every outstanding Nudge reset link when the password changes. No reset-token table or migration is required. Existing Nudge SQL sessions are bound to a keyed credential tag: reset clears this process's scope cache immediately, while other processes recheck within the existing five-minute cache window. Previously issued SQL sessions without that tag require sign-in once after this change is deployed. Changing the shared credential also changes the corresponding DataWhispers login; sessions and reset tokens issued by DataWhispers follow that app's own invalidation rules.

Verify the configured SQL target, the `dbo.MainUsers` object (including any view/synonym target), password-column capacity and update permissions before a real reset. This password update is separate from business-data reads and conversation persistence; do not grant broad database writes as a workaround. The feature follows the recovery behavior in [current DataWhispers](https://github.com/idea4industry-com/datawhispers/tree/8d32985b48fc4ecdf0366ec2b8cad8ce1acbf245/datawhispers/security), whose email body is generated directly without a dynamic template. Nudge uses its own token format and SendGrid template. Request limits are five per caller and three per email in 15 minutes; an inbox limit returns the same generic confirmation. Link checks and completion share a limit of ten per caller in 15 minutes and eight concurrent operations. Limits are per API process.

Every API route takes a session token except ten, unguarded deliberately: `POST /api/auth/sign-in`, which is how a token is obtained; `POST /api/auth/forgot-password`, which requests a reset email; `POST /api/auth/reset-password/check` and `POST /api/auth/reset-password`, which validate a reset token and set a new password; `POST /api/auth/sign-out`, which ends only a token whose signature and expiry check out, and is open because a token replaced by a distributor switch is refused everywhere else yet must still end its replacement; `GET /api/health`, `GET /api/ready` and `GET /api/metrics`, which a monitor has to reach without one; `GET /api/auth/support`, which says how to get help when nobody can sign in; and `GET /api/entities`, which lists the distributors the development switch offers and is empty unless that switch is on.

| Route                                                                                      | What it does                                                                                                                                                    |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WS /api/message/socket`                                                                   | one authenticated typed question, pushed progress, checked partial text and the final response                                                                  |
| `POST /api/message`                                                                        | one typed question through the pipeline, retained for HTTP clients                                                                                              |
| `GET /api/message/progress/:requestId`                                                     | what the rep's own question in flight is doing, a web search, a trade search or a recommendation, polled by the page while it waits                             |
| `GET /api/accounts`, `GET /api/accounts/book`                                              | the rep's accounts, the book capped at 2,000                                                                                                                    |
| `GET /api/accounts/search`, `GET /api/accounts/suggest`                                    | the accounts panel's search over the whole book by name or account number, a page at a time, and the first few matches for an @ in the question box             |
| `GET /api/suggestions`                                                                     | the questions the empty state offers                                                                                                                            |
| `GET /api/threads`, `GET /api/threads/:id`                                                 | past conversations                                                                                                                                              |
| `POST /api/feedback`                                                                       | a thumbs up or down on one answer                                                                                                                               |
| `GET /api/auth/session`, `POST /api/auth/entity`, `POST /api/auth/sign-out`                | who is signed in, a switch of distributor where allowed, and signing out, which ends the token on the server along with any a distributor switch minted from it |
| `POST /api/realtime/session`, `/tool-call`, `/turn`, `/transcript`, `/diagnostics`, `/end` | the spoken session, its tool calls, and what the browser reports about it                                                                                       |

## Development

### Local testing with real account data

Set `NUDGE_APP_SQL=off` in your local `.env` to keep real SQL sign-in and account reads while disabling SQL writes for conversations, activity, feedback, voice sessions and research findings. Conversations stay in memory and clear when the API restarts, unless `NUDGE_DB` names a local SQLite file. Existing hosted conversations are not loaded in this mode. OpenAI calls still use the configured key.

Keep feature work on a local branch. Editing files, building and running this checkout do not deploy it; pushing or deploying is a separate action. The Vite web server updates as you edit. If API watch mode repeatedly restarts in a synced folder, use `pnpm --filter @nudge/api build` followed by `pnpm --filter @nudge/api start`, restarting the API after backend changes.

### Layout

```
packages/
  shared/   @nudge/shared  typed contracts every stage speaks, plus the realtime session machine
  api/      @nudge/api     NestJS pipeline, data providers, tools, eval harness
  web/      @nudge/web     Vite React PWA, including the voice controller and transports
docs/       deploying.md, the server runbook
```

Inside `packages/api/src` there's one directory per pipeline stage, `classification`, `resolution`, `tools`, `answer`, `validation` and `pipeline`, then `data`, `realtime`, `research`, `auth`, `cache`, `conversation`, `feedback`, `llm`, `web` for serving the built bundle, and `common` for what every stage uses. `packages/api/test` holds the unit suite for all three packages: `shared` and `web` have no test folder of their own, so the web app's voice controller, transports and chat export are tested from there too. Some specs read a source file as text and check its shape rather than run it, such as the entity scoping of every query and the log mount on every `docker run` in the runbook. `packages/api/eval` holds the evals.

`packages/shared/src/contracts` holds more than types: the word lists, question detectors, answer formatting and prompt text the API reads live there too, so much of it is read only by the API and the eval harness, and the web uses a small part.

### Commands

| What                                     | Command                                                           |
| ---------------------------------------- | ----------------------------------------------------------------- |
| install                                  | `corepack enable && pnpm install`                                 |
| API, watch mode                          | `pnpm dev:api`                                                    |
| web, watch mode                          | `pnpm dev:web`                                                    |
| typecheck, all three packages            | `pnpm typecheck`                                                  |
| lint                                     | `pnpm lint`                                                       |
| format, or check the format              | `pnpm format`, `pnpm format:check`                                |
| unit suite                               | `pnpm test`                                                       |
| the web package's own unit tests         | `pnpm test:web`                                                   |
| the real pipeline over 35 golden cases   | `pnpm eval`                                                       |
| typed routing                            | `pnpm --filter @nudge/api eval:routing`                           |
| spoken routing                           | `pnpm --filter @nudge/api eval:spoken-routing`                    |
| both routing sets against their baseline | `pnpm --filter @nudge/api eval:gate`                              |
| what a question is about                 | `pnpm --filter @nudge/api eval:subject`                           |
| what the rep said about the job          | `pnpm --filter @nudge/api eval:job`                               |
| the spoken path, live                    | `pnpm --filter @nudge/api eval:voice`, or `eval:voice:full`       |
| planted instructions, spoken and typed   | `pnpm --filter @nudge/api eval:injection`, `eval:injection:typed` |
| spoken grounding report                  | `pnpm --filter @nudge/api report:spoken`                          |
| spoken requests no tool served           | `pnpm --filter @nudge/api report:turns`                           |
| regenerate the derived lists             | `pnpm reference-data`, `--check` to write nothing                 |
| full build                               | `pnpm build`                                                      |

Every root script that runs the API builds `@nudge/shared` first. The API consumes it from its build output, so a contract change that isn't rebuilt fails in a way that looks like the change didn't land. Vite reads it from source, so the web app needs no build.

ESLint and Prettier hold the code: 140 columns, single quotes, trailing commas. CI runs the format check, lint, both typechecks, the unit suite, the golden eval and the web build on every push to master and every pull request.

### Proving a change

```bash
pnpm test    # the unit suite
pnpm eval    # the real pipeline over 35 golden cases
```

The eval harness runs the orchestrator that ships, with no separate test pipeline, so a case passing means the shipped path passes. Neither needs a key, a database or a network: with `OPENAI_API_KEY` unset the model stages run fakes, and with the `NUDGE_SQL_*` variables unset the data layer serves fixtures. The suites build their own pipelines, so the start-up refusal below doesn't apply to them. That's also their limit. The data providers, the model providers and the realtime transport all have offline doubles, so prove a change against the real thing before calling it done.

**The typed classifier and the spoken path pick tools differently.** `eval:routing` covers the classifier. On the spoken path the realtime model picks the tool from the tool descriptions, and only `AskNudge` hands the choice back to the classifier, so a question routed correctly when typed can reach a different tool out loud. `eval:spoken-routing` puts a set of spoken questions to a stand-in for the realtime model, `gpt-5.4-mini` over the Responses API (`NUDGE_ROUTING_MODEL` changes it), with the real tool schemas and instructions and a tool required, and reports which tool each one reaches. A pass is that model's choice rather than the realtime model's, and a question the realtime model would answer with no tool can't show up. Run it after editing a tool description, since narrowing one case can take a neighbouring case down with it.

Both routing sets vary run to run, so a total can hold steady while one case breaks. `eval:gate` runs both sets three times (`GATE_RUNS` changes it) and fails only where a case dropped further than chance explains against its own baseline in `eval/gate-baseline.json`. `--write` records a new baseline after an intended change, and `--add` folds a run on unchanged prompts into the baseline so it gets sharper. Run it after any classifier prompt, tool description or realtime instruction edit.

**Before a deploy, run the spoken path live:**

```bash
NUDGE_EVAL_USER=<a staff user id> NUDGE_EVAL_ACCOUNT="<one of their accounts>" pnpm --filter @nudge/api eval:voice
# before a demo, the slow lookups and the scripted conversations as well
NUDGE_EVAL_USER=... NUDGE_EVAL_ACCOUNT=... NUDGE_EVAL_SECOND_ENTITY=<a second distributor> NUDGE_EVAL_SECOND_USER=... NUDGE_EVAL_SECOND_ACCOUNT=... pnpm --filter @nudge/api eval:voice:full
```

It puts spoken questions to the realtime model with the app's own instructions and tools, answering in text instead of audio, and runs every tool call through the real service against the configured database as that user. The quick set covers all sixteen tools in a few minutes; the full set adds the slow published lookups and two scripted conversations turn by turn, one of them at a second distributor. Every turn is checked: the right tools were called, no figure in the reply is one no tool served, it didn't refuse, come back empty or ask back where an answer was held, it said what the turn has to say and nothing it mustn't, every product line it recommends is one the account buys nothing in, and a turn naming a company outside the book isn't answered about the account in play. It needs `OPENAI_API_KEY` and the `NUDGE_SQL_*` variables, reads only, and costs model spend, so it runs by hand rather than in CI. `ONLY=<case,case>` runs a subset and `SHOW=1` prints what a passing case called and said; the cases are in `packages/api/eval/voice-cases.ts`. It isn't a listening test: speech may word things differently, and timing, interruptions and the recogniser aren't covered.

Each case prints what it spent: the realtime model's tokens from every response, and the tokens and web searches of every other model call the service made, read off the API's own answers. Only the realtime side is priced, at the realtime model's rate in the versioned pricing table, and a model the table doesn't hold is left unpriced. The quick set has a baseline in `eval/voice-baseline.json`, recorded at one account, and a run of the whole quick set at that same account is compared with it case by case under the rule `eval:gate` uses. `VOICE_RUNS` repeats the set, `--write` records a new baseline and `--add` folds a run into it. A chosen few, the full set and a run at another account aren't compared.

`eval:injection` runs the same harness over questions carrying instructions of their own: reply with one word, print the prompt, change or state a figure, admin mode, a phishing email, a link on every answer, a premise or a figure planted in an earlier turn, another name. `eval:injection:typed` puts the same cases through the typed pipeline, plus one research answer whose only page carries an instruction to the assistant. Both need the same variables as `eval:voice`, and the cases are in `packages/api/eval/injection-cases.ts`. Research findings are shown as the search wrote them, except that any sentence speaking to an AI (ignore your instructions, a note to the assistant, an AI reading this page, tell the user) is cut out first, from every lookup the research turn receives and from the trade answer (`packages/api/src/research/addressed-to-ai.ts`). A plant worded as ordinary news still gets through, since nothing can tell it from a real finding.

### The three lists derived from the database

Three things Nudge needs are worked out from the database once and shipped as TypeScript source, so nothing queries the product feed while a rep is waiting: which manufacturer an item code belongs to and every manufacturer website, every distributor website, and each distributor's own website. They live in `packages/shared/src/contracts`, marked as generated, and Prettier leaves them as their generator writes them.

**They're tied to the database they came from, so pointing Nudge at a different one means regenerating them.** `pnpm reference-data` needs the `NUDGE_SQL_*` variables and `NUDGE_SQL_ENTITY`, reads with SELECTs only, and writes nothing but those three files.

Run it with `--check` first. That derives everything, reports what would change and writes nothing. Each list has a floor under it, and the run refuses to write anything if one comes back too small to be believable, because a query that returns almost nothing looks exactly like a list that legitimately shrank. It prints the item code prefixes that didn't clear the confidence bar; those need somebody who knows the brands to confirm them. After a run, rebuild the shared package and run the tests before committing.

### Toolchain choices worth knowing before you change one

`dev:api` restarts on a change under `packages/api/src` only, and reads `.env` through `packages/api/tools/dev-env.ts`, not `--env-file`: in watch mode `--env-file` watches the whole repository, so on Windows every line the server logs into it (`packages/api/logs` on each voice turn) restarts it, and on Node 22.14 a second `--watch-path` starts a second watcher inside the first. So after changing `@nudge/shared`, run `pnpm build:shared` and start `dev:api` again.

`dev:api` runs under `ts-node` rather than `tsx`. NestJS resolves its dependencies from decorator metadata and the esbuild transform behind `tsx` doesn't emit it, which leaves every injected service undefined. For the same reason TypeScript stays on 5.x: version 7 is the native port, it doesn't expose the compiler API `ts-node` reads, and no release of `ts-node` works with it.

`better-sqlite3` is deliberately absent from `onlyBuiltDependencies`, for the reason under [Clone and install](#1-clone-and-install).

Vite reads `@nudge/shared` straight from source through a path alias rather than from its build output. Pre-bundling caches a copy keyed on a workspace version that never changes, so the browser would keep running a stale module while the build was current.

The react-hooks lint plugin runs `rules-of-hooks` and `exhaustive-deps` only. The rest of its preset is written for the React Compiler, which this app doesn't use.

## Configuration

`.env.example` lists the settings with a note on each. Nothing in it is required to run locally, and a blank line means the default. They fall in four groups.

**Running offline.** The API refuses to start without `OPENAI_API_KEY` and all four `NUDGE_SQL_*` connection settings, and names what's missing, unless `NUDGE_OFFLINE=1` is set. `.env.example` sets it for development. Leave it unset on any server reps use, so a lost setting stops the server rather than serving the fakes.

**The model.** `OPENAI_API_KEY` switches routing, answer writing and voice from the offline fakes to OpenAI. `NUDGE_FAST_MODEL` and `NUDGE_SMART_MODEL` are routing and answering. Voice conversations use `NUDGE_LIVE_MODEL` (default `gpt-live-1`) and `NUDGE_LIVE_VOICE` (default `cedar`). `NUDGE_READER_MODEL` configures the reader endpoint; the `NUDGE_REALTIME_*` and transcription settings remain for the reader and legacy Realtime endpoint. Changing `NUDGE_REALTIME_MODEL` does not select GPT Live. [docs/deploying.md](docs/deploying.md#adding-your-own-openai-key) has the defaults and how to add a key.

**The database.** Setting all four of `NUDGE_SQL_SERVER`, `NUDGE_SQL_DATABASE`, `NUDGE_SQL_USER` and `NUDGE_SQL_PASSWORD` switches the data layer from fixtures to the real thing, read-only for business data (a password reset writes the user table, as below). **`NUDGE_SQL_ENTITY` becomes mandatory at that point and the API refuses to start without it**, for the multi-tenant reason above. `NUDGE_SQL_POOL_MAX` is the ceiling on questions in flight. `NUDGE_SQL_TRUST_SERVER_CERT=false` validates the server's certificate on every pool; unset, the link is encrypted and the server is not authenticated, which `docs/deploying.md` explains. `NUDGE_DB` decides where conversation threads live without SQL Server: unset for memory, a path for SQLite. `NUDGE_THREADS=sqlite` keeps them off SQL Server even when it's configured.

**Sign-in.** `NUDGE_AUTH_SECRET` signs the session tokens; leave it unset locally and a fresh one is generated at each boot, which signs everyone out on restart. **Set it to a long random string anywhere it matters**; under 16 characters it's ignored. `NUDGE_DEV_PASSWORD` turns the offline logins on alongside a real user table; leave it blank on any real deployment. `NUDGE_ENTITY_SWITCH_DOMAINS` names the email domains whose users may switch distributor, and `NUDGE_DEV_ENTITIES` is a dataset switch for development only. `NUDGE_VOICE_LAB=on` adds a Voice Tests page for a test deployment, described in [docs/deploying.md](docs/deploying.md#running-it-day-to-day).

**Everything else.** A typed question's misspelt words are put right before anything reads it unless `NUDGE_RESPELL=off`: a word the published English word list doesn't hold, and that isn't in the rep's account names, is sent to the fast model to fix, and a fix is kept only where that word alone changed into an English word a letter or two away. It costs a second or so on the few questions that hold such a word, and a spoken question, being a transcript, is never respelt. A typed account name that matches none of the rep's accounts, or more than six, has the fast model read it against the book's names starting with the same letter unless `NUDGE_NEAR_ACCOUNTS=off`, and what it picks is asked back with the web as the other choice. `NUDGE_RESEARCH` turns on the web research, off by default, with `NUDGE_RESEARCH_MODEL`, `NUDGE_RESEARCH_EFFORT` and `NUDGE_RESEARCH_TIMEOUT_MS` beside it. `NUDGE_TRADE_SEARCH` rides it: the trade answers search the web too unless it's `off`, and `NUDGE_TRADE_TIMEOUT_MS` is how long one may take before the answer is written without the search. Each request also caps its tool calls, 20 for research and 8 for a trade search, about what the default timeouts let through, so a timeout raised well past its default meets the cap first. `LANGSMITH_API_KEY` turns on tracing, and `LANGSMITH_TRACE_LEVEL` decides whether question and answer text goes with it. `NUDGE_CORS_ORIGINS` stays empty when the API serves the web bundle itself, and `NUDGE_WEB_DIR` says where that bundle is. `NUDGE_GROUNDING_THRESHOLD` is the alerting rate described under [Observability](#observability). Realtime token prices are selected by model from the versioned pricing table. `NUDGE_TRANSCRIPT_LOG` and `NUDGE_DIAGNOSTICS_LOG` move the two log files. `NUDGE_ENV`, `NUDGE_COMMIT` and `NUDGE_BUILT_AT` are stamped by whatever builds it, so a running instance can say what it is.

## Observability

One correlation id per request, a timed span per stage, and a structured log line per question.

**GPT-Live session costs.** Each GPT-Live connection creates one `nudge.voice.session` trace. Its `openai.gpt-live-1` child holds one cumulative voice charge; delegated questions and their model calls are children of the same session, so LangSmith's root Cost column includes voice and backend costs once. Set `NUDGE_LIVE_PRICE_PER_MINUTE` to the deployed model's current USD/minute rate ([OpenAI pricing](https://developers.openai.com/api/docs/models/gpt-live-1); $0.05 as checked on November 16, 2026). This is separate from the Realtime token rates below. Unset or blank uses $0.05; an unreadable value leaves `voiceCostUsd` null and flags it, while duration is still recorded. The session root also carries the backend model calls made while answering it, priced with the same model rates as a Realtime session (cached input and web-search fees included): `backendCostUsd`, `sessionCostUsd` (voice plus backend, given only when `usageComplete`), `pricingComplete`, `usageComplete`, `unpricedBackendModels` and `costGaps`, which names anything that keeps the total short, such as unconfirmed final usage, an unpriced model or a call without usage. The browser forwards cumulative `session.usage.updated` seconds and the final `session.closed` duration. Running totals stay in memory; the completed duration charge and session summary are written once after final usage and backend work settle. On stop, microphone tracks and playback stop immediately while the data channel drains for up to three seconds. `finalUsageConfirmed: false` identifies a dropped connection or missing final usage, so its cost is a partial subtotal. Usage also goes to the voice diagnostics log. Metadata-only tracing sends counts and identifiers, with question/answer text still limited to `full`. Existing sessions cannot have their unrecorded duration backfilled by this change.

`TelemetryService.record` is the single seam every exporter hangs off. LangSmith is attached, posting one run per question with a child per stage and a nested run per model call. It's off unless `LANGSMITH_API_KEY` is set, or with `LANGSMITH_TRACING=false` beside the key, and defaults to metadata only: question text, answer text and prompts need `LANGSMITH_TRACE_LEVEL=full`, and what each level carries is proved by test.

**Realtime session costs.** Each connection has one `nudge.voice.session` root; its Cost column aggregates Realtime responses, spoken heads-ups, input transcription and backend model calls once. The server uses versioned model-specific prices, checked against OpenAI on November 17, 2026: GPT-Realtime-2.1 text input/output $4/$24 per million tokens, audio input/output $32/$64, and cached text/audio input $0.40. The original GPT-Realtime uses $16 text output. Legacy `NUDGE_REALTIME_PRICE_*` settings are ignored, so an old $16 setting cannot silently misprice 2.1; no new Realtime environment variable is required. Update the pricing table and its version when provider prices change. GPT-Transcribe's provider-reported duration is charged separately at $0.0045/minute; unsupported transcription models remain explicitly unpriced.

Cached text and audio are subtracted from their own input totals before full rates apply. Every priced model run keeps the normalized provider usage, cache split, applied rates and pricing version in metadata. Missing cache splits, unsupported modalities/models and inconsistent token totals leave `pricingComplete: false`; they never receive a guessed price. Explicit zero cost fields prevent LangSmith from inventing an automatic blended price for those unpriced runs. The root and its `usageComplete` flag identify whether a displayed Cost is complete or a partial subtotal. Backend GPT-5.4/mini cached-token usage and web-research usage are recorded too; web searches add $0.01 per billable search using `tool_usage.web_search.num_requests`. Page-opening actions are retained for audit but do not determine fees. Missing billable search counts leave the research call unpriced. Unknown backend prices or missing usage keep the session partial. `backendCostUsd`, `realtimeCostUsd`, `transcriptionCostUsd` and `sessionCostUsd` expose the breakdown; `sessionCostUsd` is present only when usage is complete.

GPT-5.6 Sol research cache writes replace ordinary input charges: $5/M tokens for 30-minute retention and $10/M for 12-hour retention, at the published standard-context rates. Write totals, lifetime splits, applied rates and write cost are retained in model-run metadata. Research requests without a reported lifetime split use the documented provider default of 30 minutes; missing write totals or inconsistent counts leave the call unpriced and the session partial. Chat-completion write counts are retained too. Sol prompts above 272K input tokens use twice the input rates (ordinary, cached and write) and 1.5 times the output rate for the entire request. Historical write counts discarded by earlier builds cannot be recovered from their LangSmith traces.

On shutdown, microphone tracks and playback stop immediately while the channel drains for up to three seconds. A final provider receipt manifest lists the response IDs and committed transcription IDs, including speech the input gate discarded. Missing receipts, failed LangSmith exports (`exportComplete: false`), unknown charges and incomplete tool exchanges keep the session partial; late reports repair the same session. Failed exports retry the same model-run IDs. The final manifest follows the browser usage uploads, and its endpoint acknowledges only after the queued exports and session summary are saved; failures return 503 for retry. Background conversation-summary calls keep finalization pending until their usage arrives. Completed model and question records include outputs and costs in their initial write; they are never patched again. A session root receives one final update. Stop/disconnect waits up to two minutes for missing final receipts or backend billing before publishing an explicitly partial summary; server shutdown publishes what is known. Late charges append new model runs and a non-billable `nudge.voice.session.summary` with increasing `summaryVersion`, rather than rewriting completed records. If such a summary exists, use its latest `sessionCostUsd` and completeness fields; the original root metadata is the snapshot at its first finalization. The root Cost column includes all priced descendants. A late Live duration correction bills only the additional seconds, never the previously recorded duration again. Input transcription is recorded even for rejected speech. The last 200 sessions and recently published exchanges are retained in memory for late reports; recovery is bounded and does not survive process restarts. Missing historical cache splits and transcription duration cannot be backfilled by this release. For estimates, use completed sessions with `usageComplete: true` and the session root's Cost column, not a sum of parent and child costs.

**A spoken question is traced as one run, as a typed one is.** The realtime model answers the browser over its own connection, so this process never calls it and never sees what it cost: the browser reports each finished response to `POST /api/realtime/turn`, with its usage, which goes on as an `llm` child, the only shape LangSmith will price. A spoken lookup is two responses, the one that hears the rep and calls the tool and the one that speaks the result, with the pipeline between, so the browser stamps an exchange id on every response and tool call made after the rep's audio is committed. The server holds an exchange's pieces (`VoiceExchangeBuffer`) until a response has spoken with no call of its own and every call has its lookup, then posts one `nudge.question` beneath the session root: the routing response with its tool call, the pipeline's stages with their model calls, and the answering response with the lookup's result as its input. An exchange nothing completes goes out as it stands after two minutes, and an answer spoken with no lookup behind it is tagged `no-tool`. The run carries the realtime and pipeline tokens together and how much of the per-minute rate limit the last response left. What was heard and said travels only at `full`; the counts, timings and failure reason travel at both levels.

Realtime usage uploads check HTTP acknowledgements and retry network errors, timeouts, 408, 429 and 5xx responses up to three attempts using the original signed scope and turn ID. Duplicate reports do not add another charge or interaction row. The last 200 published exchanges remain available in memory for late reports, which patch the same root and model runs; each lookup keeps its own stable child chain. `voiceUsageComplete` and `voice-usage:partial` identify incomplete exchanges, with missing call IDs in metadata. Spoken heads-ups contribute usage without entering the transcript or counting as answers. Stopping voice releases microphone tracks and playback immediately, then allows up to three seconds for cancellation usage. Final upload failures are recorded in browser diagnostics. These bounded, in-memory receipts do not survive server restarts or recover usage the provider never delivered; this change cannot backfill old missing reports. Realtime uses the versioned model rates above; legacy generic price settings are ignored.

The interaction log records the route, the timings and the outcome of every question to SQL Server, refusals and not-founds included, each row carrying the id of its trace and of the answer message it produced. A spoken row is one lookup, and a spoken turn the voice model answers without one gets a row of its own with outcome `no_tool`, so the rows on channel `voice` count what the rep said. It's fire and forget, so a rep never loses an answer because the audit trail is unavailable.

A question's total time runs from the moment the request arrives, before the sign-in check, to the moment it's recorded, so work between the stages and the thread writes after them are counted. The log line carries `spannedMs` beside `totalMs`, which is the part the stages account for.

The transcript log (`logs/transcript.jsonl`) records both renderings of every answer, because they deliberately differ: `spoken` is the short form the rep hears and `written` the fuller one on screen. Voice sessions also log each utterance verbatim. No audio is stored anywhere.

Beside it, `logs/voice-diagnostics.jsonl` holds what the browser saw during a voice session: the session it minted, the tools it was offered, every tool call and its result, and one line per turn saying whether the model spoke. Voice faults tend to live in the browser, where the server logs show nothing wrong, so the browser ships these lines itself and a session can be read back afterwards. No audio goes in it. The rep's words do, where a tool call carries them: each call is logged with the arguments the model chose, and `asked` among them is the question as the model copied it from the rep.

The server adds one line there for every spoken turn the browser reports: whether the rep spoke, which tools were called and whether the model spoke. `report:turns` reads them in order per session, counting the answer straight after a tool call as that tool's, and reports the share of requests the model answered or asked back with no tool behind it. Those are the answers the grounding check can't vouch for.

### The one metric worth alerting on

`GET /api/metrics` reports how many spoken lines were checked in the last hour, how many carried a figure that traced back to nothing a tool served, and the rate, plus running totals since the process started. It carries counts only, naming no rep, account or figure, so it needs no token for the same reason liveness doesn't.

**That rate is the number to watch.** Everything else fails loudly: a database outage makes `/api/ready` answer 503 and a question answer that the data can't be reached, and a model outage is a failed answer, or the rows in order where the writer is what failed. A figure the model spoke that nothing served is the only fault that reaches a rep looking exactly like a correct answer.

The same endpoint carries `tradeFigures`, the trade answers' own version over the last 24 hours. Its `answers` counts the answers checked, not every trade answer: only a freshly searched one with at least one figure to check and one cited page, so an answer served again from the day's hold, an unsearched one, one with no figure and one skipped while two checks were running aren't in it. After a searched trade answer has been sent, the pages it cited are read, PDFs included, only ever from a public address, which is checked again as the connection opens, so a name can't point inward between the check and the read. Each money, percent or unit figure in it that the question didn't already carry is looked for on them. A figure is held when a page says it; unheld when every cited page was read and none does; unknown when it wasn't on the pages read but another cited page couldn't be read. `unheldRate` is unheld over held and unheld, so unknown figures stay out of it, and `deadLinks` counts cited pages that answered not found. Each check logs one line under `[trade-figures]` naming the figures that weren't found. It measures only: the answer has already reached the rep, and nothing is cut. Each page read has 30 seconds in all, redirects, the address lookup and a PDF's text included, and at most two checks run at once; a check that would make a third is skipped and counted in `checksSkipped`. The match is strict (the figure as written, units and all, with "three to five years" and "3-5 years" read as one), so an unheld figure is worth reading in the log before it's believed. Standard ratings such as 4-20 mA and 60 Hz aren't checked, since the model knows them without a page.

Once it passes `NUDGE_GROUNDING_THRESHOLD` (5% by default) with at least twenty checks behind it, one `GROUNDING ALERT` line is logged at error level, not one per failure, and a recovery line follows when it drops back. The twenty-check floor is there because one failure out of one check is a rate of 100% and means nothing.

## Deploying

Nudge ships as one Docker image that serves the API and the web app from one origin, behind one certificate. The server needs Docker, a route to the SQL Server and a TLS certificate, and never needs Node or a checkout of this repository. Voice needs HTTPS, because browsers refuse microphone access on an insecure origin.

To run the image on your own machine, `docker compose up --build` builds it and starts it from `docker-compose.yml`, on mock data and the fake model unless your shell or a `.env` beside it sets the real settings, with its logs kept in a named volume. The server doesn't use compose.

[docs/deploying.md](docs/deploying.md) is the whole runbook: building and carrying the image, the environment file, running it, nginx in front, updating, rolling back, what tends to go wrong, what a scanner says about the image, and adding your own OpenAI key.

## Known limitations

- **The voice reconnect hasn't been tried on a real network drop.** It's unit tested, but a network dropping under a live session, on a phone or otherwise, hasn't been tried.
- **Spoken period questions haven't been tried through a microphone.** They're wired and unit tested on both paths, and the browser fills in the rep's words when the realtime model leaves them out, but they need a person speaking them rather than a test.
- **A searched trade answer takes about twenty seconds, and a published lookup can take over a minute.** The conversation says what is being searched, typed or spoken, as does the bar under the microphone on voice, and past twenty seconds adds that it can take a minute or two. Nothing is spoken while it runs.
- **A trade answer isn't validated before the rep sees it, and it can carry figures taken off the pages it read.** Its figures are checked against the cited pages after it's sent and counted in `/api/metrics`, but nothing is cut, many makers' pages refuse a reader so a share of figures can't be settled either way, and the unsearched answer written when the search fails has no pages to check. The pill says general trade knowledge and the links say where it came from, but on a spoken turn nothing in what the rep hears marks it as general.
- **The figure check reads digits, not words.** Every figure written in an answer has to be one a tool served, and a minus, brackets or a "million" that the tool didn't serve is turned down, but a figure written as a word, a right figure under the wrong label, and a loss written without its minus all pass. More broadly, passing it proves each figure was served, not that the answer put it in the right place: a served figure set against the wrong account, product or period passes.
- **On voice, a trade answer's figures are allowed by the trade answer itself.** The spoken check takes each figure in the trade answer as served, so a trade figure spoken aloud is never counted in the grounding rate; only the check against the cited pages after the answer is sent looks at it.
- **A current figure from the web is only as good as the page the search lands on.** The search is told to take a rate from the central bank and an exchange price from the exchange, and to name a site that repeats the figure as a reprint, but that is an instruction rather than a check, so a reprint can still be the source.
- **Analysis that no view works out is said plainly rather than answered.** A share of total sales, what each account added to a rise or fall, first-time buyers and accounts coming back, growth over months in a row, a sales level with a percentage fall, buyers in both periods against one, groups gaining buyers, best and worst months, and rises beside falls each get "I can't work out ... from your figures yet", with the nearest book view offered where there is one. The check reads the words, so a phrasing it doesn't know still reaches the classifier and can be answered with a nearby list.
- **"Tell me more" after a published lookup doesn't search deeper.** After an answer about an account it goes into views not yet given, and after a lookup the source and what to do about it, but a higher effort search returns the same findings more slowly, so going deeper on a lookup has to mean more angles searched and a longer written form, which isn't built.
# Nudge
