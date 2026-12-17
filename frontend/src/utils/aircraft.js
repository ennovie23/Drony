export const sourceLabel = (source) => ({ file: 'Test video', webcam: 'Webcam', dji: 'Phantom 4' })[source] ?? 'Unknown source';
export function coordinates(flight) {
    return flight?.latitude == null || flight.longitude == null ? 'Unavailable'
        : `${flight.latitude.toFixed(6)}, ${flight.longitude.toFixed(6)}`;
}
