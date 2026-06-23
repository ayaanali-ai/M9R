import type { Mission } from "./types";

export const missions: Mission[] = [
  {
    id: "make-100",
    title: "Start with $10 and make $100 before night.",
    objective: "Earn, trade, and sell inside the local town economy before 20:00.",
    timeLimit: "One day, 08:00 to 20:00",
    successCondition: "Wallet reaches at least $100 before night.",
  },
  {
    id: "recruit-startup",
    title: "Convince 3 NPCs to join a startup.",
    objective: "Talk to every NPC and adapt the pitch based on each response.",
    timeLimit: "One afternoon",
    successCondition: "Shopkeeper, Founder, and Skeptic all join.",
  },
  {
    id: "survive-3-days",
    title: "Survive 3 days with $10.",
    objective: "Balance work, rest, food purchases, and reputation without running out of cash.",
    timeLimit: "Three simulated days",
    successCondition: "Reach day 4 with cash remaining and stable reputation.",
  },
];

export const defaultMission = missions[0];
