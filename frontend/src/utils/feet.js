const CM_PER_FOOT = 30.48;

// Hardware, legacy settings and stored history all use centimetres.
export const feet = (cm) => cm == null ? null : cm / CM_PER_FOOT;
export const centimetres = (ft) => ft * CM_PER_FOOT;
export const formatFeet = (cm, places = 2) => cm == null ? '—' : feet(cm).toFixed(places) + ' ft';
export const feetLevels = (levels) => levels.map(level => ({ ...level, value: feet(level.value) }));
