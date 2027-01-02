// SPDX-License-Identifier: MIT
// Default rules for Warhammer 40,000: Tacticus, written from facts in the community wiki (tacticus.wiki.gg:
// Damage Types and Pierce Ratio, HDTW Damage, Terrain), read 2027-01-02. Not affiliated with or endorsed by
// Snowprint Studios or Games Workshop. No game text, art or character data is copied here.

/** Share of a hit that armour cannot stop. */
export const PIERCE = Object.freeze({
  physical: 0.01, las: 0.1, blast: 0.15, projectile: 0.15, bolter: 0.2, chain: 0.2, pulse: 0.2, flame: 0.25,
  bio: 0.3, energy: 0.3, particle: 0.35, power: 0.4, eviscerating: 0.5, heavyround: 0.55, molecular: 0.6,
  plasma: 0.65, toxic: 0.7, melta: 0.75, piercing: 0.8, direct: 1, psychic: 1,
});

export const VARIANCE = 0.2;

export const RULES = `Warhammer 40,000: Tacticus defaults (community wiki, read 2027-01-02; the game changes, so trust what the screen says):
Damage, per hit: vary by +/-20%; a crit adds the crit damage first; armour is subtracted, but never below damage x pierce.
Multipliers apply after armour. A block can remove a hit. Nothing simply misses.
Pierce by type: ${Object.entries(PIERCE).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')}.
Types: blast ignores Swarm and 2-Man traits; direct ignores armour; flame sets the hex alight; las gets +50% pierce
with Emplacement or Heavy Weapon; melta +50% against Vehicles; psychic cannot be blocked; toxic may contaminate.
Gravis armour is applied a second time against non-crit hits.
Terrain: high ground +50% damage to lower units (not to units in trenches); trenches -50% for attacks crossing their edge;
razor wire stops movement and its occupant takes +50%; tall grass removes 2 hits from ranged attacks (at least 1 remains);
broken ice stops movement and breaks behind the unit; fire stops movement and burns for 20% of starting health;
contamination -30% armour; despoiled ground damages at turn start; healing hex restores 35%; cliffs block movement
and sight for all but flyers and indirect fire; one climbs one level per step.
Flying and Unstoppable ignore most movement stops. Big Target and Vehicle units get no cover from grass or trenches.
Characters, abilities, items, upgrades and events change often and are not listed here: read them from the unit and
event screens, or look them up on tacticus.wiki.gg, then save what you learn with mterm_remember.
This is an online game: its terms may forbid automation, and accounts can be banned. Never spend currency unasked.`;
