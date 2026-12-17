// Reject partial or legacy evidence. The detector samples only selected frames.
export function corroborated(box, elapsed = 0) {
    const v = box?.verification;
    return box?.label === 'fire' && !box.held && Number.isFinite(box.confidence) &&
        box.confidence >= .70 && box.confidence <= 1 && v?.state === 'corroborated' &&
        v.reason === 'match' && v.screen === null && Array.isArray(v.objects) &&
        v.checks === 2 && Number.isFinite(v.ageMs) && v.ageMs >= 0 &&
        v.ageMs + Math.max(0, elapsed) <= 3500;
}

export function contextLabel(v) {
    if (v?.screen) return 'Possible screen image · ' + v.screen;
    return ({
        checking: 'Checking surroundings',
        repeat: 'Waiting for a second matching mask',
        weak: 'Low detection confidence',
        held: 'No current flame box',
        expired: 'Context needs a fresh check',
        unavailable: 'Context or mask unavailable',
        noMask: 'No reliable mask match',
        match: 'Matching flame mask',
    })[v?.reason] ?? 'No verification data';
}

export function fireAssessment(boxes) {
    const fires = Array.isArray(boxes) ? boxes.filter(b => b?.label === 'fire') : [];
    const primary = fires.find(b => b.primary) ?? fires[0];
    const v = primary?.verification;
    const verified = corroborated(primary);
    const title = verified ? 'Fire visually corroborated' : v?.screen ? 'Possible screen image' :
        v?.state === 'suspected' ? 'Suspected fire' : 'Unverified fire';
    const detail = verified ? 'Two visual checks agree' :
        v?.screen ? 'Flame overlaps ' + v.screen : contextLabel(v);
    return { verified, title, detail, objects: Array.isArray(v?.objects) ? v.objects : [],
        blocked: fires.filter(b => !corroborated(b)).length };
}
