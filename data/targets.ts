import type { Target } from "../lib/types.ts";

/**
 * The imaging order book.
 *
 * Real places, real coordinates, spread deliberately across latitudes. Latitude
 * is not cosmetic here: a sun-synchronous orbit converges near the poles, so a
 * target at 64 N gets many more opportunities per day than one on the equator.
 * A tasking engine that is only ever tested on mid-latitude targets will look
 * far better than it is.
 *
 * Priority is the value of the picture, not the urgency of the requester. It is
 * what the coupled decision layer weighs when a satellite has to give up a
 * collect: dropping a flood-extent frame costs more than dropping a routine
 * port survey, and the system has to be able to say so numerically.
 */
export const TARGETS: Target[] = [
  {
    id: "brahmaputra-flood",
    name: "Brahmaputra floodplain, Assam",
    latDeg: 26.2,
    lonDeg: 92.9,
    priority: 95,
    rationale: "monsoon flood extent, embankment breach mapping",
  },
  {
    id: "paradip-cyclone",
    name: "Paradip coast, Odisha",
    latDeg: 20.3,
    lonDeg: 86.6,
    priority: 92,
    rationale: "post-landfall damage assessment",
  },
  {
    id: "herat-quake",
    name: "Herat province",
    latDeg: 34.4,
    lonDeg: 62.2,
    priority: 90,
    rationale: "structural collapse survey, road access",
  },
  {
    id: "attica-fire",
    name: "Attica wildfire front",
    latDeg: 38.1,
    lonDeg: 23.7,
    priority: 88,
    rationale: "active burn perimeter",
  },
  {
    id: "grindavik-volcano",
    name: "Grindavik fissure, Reykjanes",
    latDeg: 63.8,
    lonDeg: -22.4,
    priority: 70,
    rationale: "lava field advance toward infrastructure",
  },
  {
    id: "kariba-dam",
    name: "Kariba dam wall",
    latDeg: -16.5,
    lonDeg: 28.8,
    priority: 55,
    rationale: "reservoir level and spillway condition",
  },
  {
    id: "rotterdam-port",
    name: "Port of Rotterdam",
    latDeg: 51.95,
    lonDeg: 4.14,
    priority: 40,
    rationale: "routine berth occupancy survey",
  },
];

export const TARGET_BY_ID: Record<string, Target> = Object.fromEntries(
  TARGETS.map((t) => [t.id, t]),
);
