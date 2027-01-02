/**
 * The lessons. One list for three things: the words under the videos, what the
 * voice says, and where the live guide points in the app itself.
 *
 * The videos in public/tour are recorded from these steps, and public/tour/
 * cues.json says at which second each step begins. After changing a step,
 * record its chapter again (see AGENTS.md).
 */
export interface TourStep {
  /** The screen, as its tab and the page inside it. */
  tab: string;
  sub?: string;
  /** What to point at: the words on a button, heading or field. */
  find?: string;
  say: string;
  /**
   * What the video does there: a button to press, or words to type in a field.
   * The live guide only points and never does it for you.
   */
  act?: Array<{ press: string } | { type: string; in: string }>;
}
export interface Chapter {
  id: string;
  title: string;
  about: string;
  level: "basic" | "advanced";
  steps: TourStep[];
  /** One question afterwards. The first answer is the right one. */
  ask: { q: string; a: [string, string, string] };
}

export const CHAPTERS: Chapter[] = [
  {
    id: "start",
    title: "Finding your way",
    about: "The first screen, the menus and the search.",
    level: "basic",
    steps: [
      {
        tab: "dashboard",
        find: "Dashboard",
        say: "This is the first screen. It shows what was sold, what is owed and what needs you.",
      },
      {
        tab: "dashboard",
        find: "Current Pump Prices",
        say: "Your pump prices are here. In Kenya they follow EPRA's price for your town.",
      },
      {
        tab: "dashboard",
        find: "Quick Actions",
        say: "These buttons open the work you do most, such as a sale, a shift or an invoice.",
      },
      {
        tab: "dashboard",
        find: "Tank Levels",
        say: "Further down you see how much fuel is left in each tank.",
      },
    ],
    ask: {
      q: "Where do your pump prices in Kenya come from?",
      a: [
        "EPRA's price for your town",
        "An average of other stations",
        "Last month's price",
      ],
    },
  },
  {
    id: "shift",
    title: "Closing a shift",
    about: "Photograph the sheet and let the app do the sums.",
    level: "basic",
    steps: [
      {
        tab: "sales",
        sub: "record",
        find: "Close Shift",
        say: "At the end of a shift, open Sales Tracking and choose Close Shift.",
      },
      {
        tab: "sales",
        sub: "record",
        find: "Take photo",
        say: "Photograph the page with the meter readings. The app reads the numbers for you.",
      },
      {
        tab: "sales",
        sub: "record",
        find: "Nozzles",
        say: "Check the readings of every nozzle here. You can correct any of them.",
      },
      {
        tab: "sales",
        sub: "record",
        find: "Cash counted",
        say: "Write how much cash was counted. The app says at once if money is missing.",
      },
      {
        tab: "sales",
        sub: "record",
        find: "Close shift",
        say: "Close the shift, and the report is ready to send on WhatsApp.",
      },
    ],
    ask: {
      q: "What happens when the counted cash does not fit the meters?",
      a: [
        "The app says how much is missing",
        "The shift is deleted",
        "Nothing is shown",
      ],
    },
  },
  {
    id: "till",
    title: "Selling at the till",
    about: "One sale, from the fuel to the receipt.",
    level: "basic",
    steps: [
      {
        tab: "pos",
        find: "Quick Fuel Sale",
        say: "For one sale, open Point of Sale and choose the fuel.",
        act: [
          { press: "Super Petrol (" },
          { type: "20", in: "Litres" },
          { press: "Add" },
        ],
      },
      {
        tab: "pos",
        find: "Customer Info",
        say: "Type the customer's name if you like. A name you used before is written the same way again.",
        act: [{ type: "lake transport", in: "Customer Name" }],
      },
      {
        tab: "pos",
        find: "Payment Method",
        say: "Choose how it is paid. For cash it works out the change. For M-PESA, ask the customer's phone or paste their code. One sale can be paid in parts.",
        act: [{ press: "M-PESA" }],
      },
      {
        tab: "pos",
        find: "Recent Transactions",
        say: "Every sale is listed here, and you can print its receipt again.",
      },
    ],
    ask: {
      q: "Which choice is for a customer who pays later?",
      a: ["On account", "Cash", "Card"],
    },
  },
  {
    id: "prices",
    title: "Prices and EPRA",
    about: "How prices follow EPRA, and how to plan a change.",
    level: "basic",
    steps: [
      {
        tab: "fueltypes",
        sub: "fueltypes",
        find: "Fuel Types",
        say: "All your fuels and their prices are in the Fuel Type Manager.",
      },
      {
        tab: "fueltypes",
        sub: "scheduler",
        find: "Pricing Mode",
        say: "On automatic, petrol, diesel and kerosene change by themselves when EPRA's prices change.",
      },
      {
        tab: "fueltypes",
        sub: "scheduler",
        find: "EPRA price for",
        say: "Choose your town here, because EPRA has another price for every town.",
      },
      {
        tab: "fueltypes",
        sub: "scheduler",
        find: "Plan new prices",
        say: "You can also plan a lower price for a day and time. You are asked before any price that is not EPRA's.",
      },
    ],
    ask: {
      q: "You type a price above EPRA's. What happens?",
      a: [
        "The app stops and offers EPRA's price",
        "It is saved",
        "The pump is switched off",
      ],
    },
  },
  {
    id: "stock",
    title: "Deliveries and tanks",
    about: "Fuel that comes in and what is left.",
    level: "basic",
    steps: [
      {
        tab: "offloading",
        sub: "deliveries",
        find: "New Offloading",
        say: "When a tanker comes, write the delivery here, or photograph the delivery note.",
      },
      {
        tab: "offloading",
        sub: "deliveries",
        find: "Photograph document",
        say: "From a photo the app fills in the truck, the litres and the price.",
      },
      {
        tab: "inventory",
        find: "Tank Monitor",
        say: "The Tank Monitor compares the dipstick with what should be in the tank.",
      },
      {
        tab: "inventory",
        find: "Products",
        say: "Oil, gas and other goods of the shop are under Products.",
      },
    ],
    ask: {
      q: "What does the Tank Monitor compare?",
      a: [
        "The dipstick and what should be there",
        "Two stations",
        "Petrol and diesel",
      ],
    },
  },
  {
    id: "credit",
    title: "Customers who pay later",
    about: "Accounts, payments, reminders and their own page.",
    level: "basic",
    steps: [
      {
        tab: "credit",
        sub: "accounts",
        find: "New Account",
        say: "Open an account for each customer who pays later, with a limit.",
      },
      {
        tab: "credit",
        sub: "accounts",
        find: "Record payment",
        say: "When they pay, press Record payment. The balance goes down at once.",
        act: [{ press: "Record payment" }],
      },
      {
        tab: "credit",
        sub: "reminders",
        find: "Debt Payment Reminders",
        say: "Reminders are written for you, politely or firmly, and go by WhatsApp, text message or email.",
      },
      {
        tab: "credit",
        sub: "portal",
        find: "Customer Portal",
        say: "Each customer can have a page of their own with the balance, invoices and ways to pay.",
      },
    ],
    ask: {
      q: "What can a customer see on their own page?",
      a: ["Only their own account", "All customers", "Your bank balance"],
    },
  },
  {
    id: "invoice",
    title: "Invoices",
    about: "Make one, send it and see who paid.",
    level: "basic",
    steps: [
      {
        tab: "invoice",
        find: "New invoice",
        say: "Choose the customer and add what was sold.",
        act: [{ type: "Lake Transport", in: "Customer" }],
      },
      {
        tab: "invoice",
        find: "Add Item",
        say: "Each line has a quantity and a price. The tax is added for you.",
        act: [{ press: "+ Diesel" }],
      },
      {
        tab: "invoice",
        find: "Preview",
        say: "On the right you see the invoice as the customer gets it.",
      },
      {
        tab: "invoice",
        find: "Save invoice",
        say: "Save it, then download it, print it or send it on WhatsApp.",
      },
    ],
    ask: {
      q: "Who adds the tax on an invoice?",
      a: ["The app", "The customer", "Nobody"],
    },
  },
  {
    id: "team",
    title: "Your team",
    about: "Who is here, the plan of the week, and days off.",
    level: "basic",
    steps: [
      {
        tab: "team",
        sub: "today",
        find: "Here now",
        say: "Team Manager opens with today: who is here, who should be here, and who comes later.",
      },
      {
        tab: "team",
        sub: "today",
        find: "Waits for you",
        say: "What waits for your answer is listed below, such as a shift nobody signed out of.",
      },
      {
        tab: "team",
        sub: "shifts",
        find: "Plan shifts",
        say: "Plan the week here. Press a day next to a name, or copy the week before.",
      },
      {
        tab: "team",
        sub: "leave",
        find: "Leave",
        say: "Days off are counted under Leave, with the least that the law gives.",
      },
    ],
    ask: {
      q: "What is the quickest way to plan a week like the last one?",
      a: ["Copy the week before", "Type every shift again", "Print the plan"],
    },
  },
  {
    id: "money",
    title: "Money and reports",
    about: "Spending, M-PESA, profit and tax.",
    level: "basic",
    steps: [
      {
        tab: "expenses",
        find: "Add Expense",
        say: "Write what the station spends. Costs from the shift page are here already.",
        act: [{ press: "Add Expense" }],
      },
      {
        tab: "mpesa",
        find: "M-PESA Inflow Analyzer",
        say: "Upload an M-PESA statement, and the app finds the payments that belong to your sales.",
      },
      {
        tab: "reports",
        find: "Overall Report",
        say: "The Reports Center has profit, cash and the returns for KRA.",
      },
      {
        tab: "reports",
        find: "Report Period",
        say: "Choose the days, then print the report or save it as PDF or Excel.",
      },
    ],
    ask: {
      q: "Where are the returns for KRA?",
      a: ["In the Reports Center", "In Point of Sale", "In Web Studio"],
    },
  },
  {
    id: "access",
    title: "Access for others",
    about: "Sign-in names, and changes that wait for you.",
    level: "advanced",
    steps: [
      {
        tab: "team",
        sub: "access",
        find: "Give a name and password",
        say: "A worker without an account gets a name and a password here, and sees only what you open.",
      },
      {
        tab: "team",
        sub: "access",
        find: "Invite by email",
        say: "A manager with an account of their own is invited by email.",
      },
      {
        tab: "team",
        sub: "requests",
        find: "Asked changes",
        say: "People outside this app can only ask for a change. It waits for you here, with a clock.",
      },
      {
        tab: "team",
        sub: "requests",
        find: "How long a request waits",
        say: "You choose how long. Without your approval in that time, your records stay as they are.",
      },
    ],
    ask: {
      q: "A worker asks for a change and nobody answers in time. What happens?",
      a: [
        "Nothing is changed",
        "It is changed anyway",
        "The worker is removed",
      ],
    },
  },
  {
    id: "web",
    title: "Your web page",
    about: "A page for everybody, and pages for partners.",
    level: "advanced",
    steps: [
      {
        tab: "webstudio",
        sub: "mini",
        find: "Put it online",
        say: "Web Studio makes a web page of your station, with the prices of today.",
      },
      {
        tab: "webstudio",
        sub: "mini",
        find: "Look and parts",
        say: "Choose colors, pictures and what the page shows.",
      },
      {
        tab: "webstudio",
        sub: "mini",
        find: "Links for customers",
        say: "Here you also make a page for one customer, driver or supplier. It always shows your records as they are now.",
      },
    ],
    ask: {
      q: "You change a price. What does your web page show?",
      a: ["The new price, by itself", "The old price", "No price"],
    },
  },
  {
    id: "care",
    title: "Keeping records right",
    about: "Papers, permits, names and backups.",
    level: "advanced",
    steps: [
      {
        tab: "regional",
        sub: "documents",
        find: "Upload / Track Document",
        say: "Keep your permits here. The app warns you before one runs out.",
      },
      {
        tab: "documents",
        find: "Select Files",
        say: "Every other paper goes into the Document Center, which sorts it into folders.",
      },
      {
        tab: "settings",
        sub: "names",
        find: "Names and spelling",
        say: "One customer written in two ways is counted as two. Here they become one again.",
      },
      {
        tab: "data",
        find: "Make a backup",
        say: "Make a backup now and then. It is a file with all your records.",
      },
    ],
    ask: {
      q: "One customer is written in two ways. Where do you correct it?",
      a: ["Settings, Names and spelling", "Point of Sale", "Fuel Offloading"],
    },
  },
];

/** When each step begins, in seconds, for the wide and the phone video. */
export type Cues = Record<
  string,
  Partial<Record<"wide" | "phone", { length: number; at: number[] }>>
>;
export const stepAt = (at: number[], time: number): number => {
  let i = 0;
  while (i + 1 < at.length && at[i + 1] <= time + 0.05) i++;
  return i;
};

/** Only what this person's menus have. */
export const chaptersFor = (tabs: string[]): Chapter[] =>
  CHAPTERS.map((c) => ({
    ...c,
    steps: c.steps.filter((s) => !tabs.length || tabs.includes(s.tab)),
  })).filter((c) => c.steps.length);

/** The thing on the screen that a step is about. */
export function findOnScreen(
  words: string,
  root: ParentNode,
): HTMLElement | null {
  const want = words.toLowerCase();
  let best: { el: HTMLElement; n: number } | null = null;
  for (const el of root.querySelectorAll<HTMLElement>(
    "h1,h2,h3,h4,button,[role=tab],label,legend,summary,a",
  )) {
    const text = (el.getAttribute("aria-label") || el.textContent || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    const at = text.indexOf(want);
    if (at < 0 || at > 6) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    // The shortest text is the closest match: the button, not its whole card.
    // "Close shift" and "Close Shift" are two buttons.
    const n =
      text.length -
      want.length +
      ((el.getAttribute("aria-label") || el.textContent || "").includes(words)
        ? 0
        : 3);
    if (!best || n < best.n) best = { el, n };
  }
  return best?.el ?? null;
}

/** A title stands for the whole part under it, when that fits the screen. */
export function partOf(el: HTMLElement, height: number): HTMLElement {
  if (!/^(H\d|LABEL|LEGEND)$/.test(el.tagName)) return el;
  let best = el;
  let up = el.parentElement;
  for (let i = 0; i < 4 && up && up.tagName !== "MAIN"; i++) {
    const r = up.getBoundingClientRect();
    if (r.height > height * 0.5) break;
    best = up;
    up = up.parentElement;
  }
  return best;
}
