// Is a room dark? Its deck's power out (sim/shipevents.js), its fuse box shot (sim/hazards.js
// blowFuse), or every lamp in it shot out (sim/hazards.js breakLamp): the squad sees no further
// than its flashlights, and whatever hunts them hears the better for it. (A flare lights it
// regardless - vis/sight.js and sim/kit.js check that themselves.)
export const unlit = (room) => !!(room && (room.powerOut || room.lightsOut));
