export const niceDateTs = (ts) => new Date(Number(ts) * 1000).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
