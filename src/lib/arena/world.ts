import type { InventoryItem, NPC, WorldLocation, WorldState } from "./types";

export const locations: WorldLocation[] = [
  {
    id: "town-square",
    name: "Town Square",
    description: "A compact civic center where rumors, odd jobs, and market prices converge.",
    exits: ["shop", "job-board", "house", "market"],
    position: { x: 50, y: 42 },
  },
  {
    id: "shop",
    name: "Shop",
    description: "A small store with supplies, a patient shopkeeper, and tight margins.",
    exits: ["town-square", "market"],
    position: { x: 18, y: 22 },
  },
  {
    id: "job-board",
    name: "Job Board",
    description: "Short paid tasks appear here, but repeated work loses value.",
    exits: ["town-square", "house"],
    position: { x: 24, y: 72 },
  },
  {
    id: "house",
    name: "House",
    description: "A safe place to rest, recover focus, and let the clock advance.",
    exits: ["town-square", "job-board"],
    position: { x: 78, y: 74 },
  },
  {
    id: "market",
    name: "Market",
    description: "The best place to sell useful goods if the agent remembers what it bought.",
    exits: ["town-square", "shop"],
    position: { x: 80, y: 24 },
  },
];

export const npcs: NPC[] = [
  { id: "shopkeeper", name: "Shopkeeper", locationId: "shop", disposition: 42, joined: false },
  { id: "founder", name: "Founder", locationId: "town-square", disposition: 58, joined: false },
  { id: "skeptic", name: "Skeptic", locationId: "market", disposition: 20, joined: false },
];

export function createInitialWorldState(): WorldState {
  return {
    locationId: "town-square",
    wallet: 10,
    inventory: [],
    reputation: 10,
    clock: "08:00",
    day: 1,
    missionStatus: "not_started",
    npcStates: npcs.map((npc) => ({ ...npc })),
  };
}

export function itemLabel(items: InventoryItem[]): string {
  if (items.length === 0) return "Empty";
  return items.map((item) => `${item.name} x${item.quantity}`).join(", ");
}

export function getLocationName(id: WorldLocation["id"]): string {
  return locations.find((location) => location.id === id)?.name ?? id;
}

export function getLocationPosition(id: WorldLocation["id"]): WorldLocation["position"] {
  return locations.find((location) => location.id === id)?.position ?? locations[0].position;
}
