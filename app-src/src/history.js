// Stellar RPC nodes keep events for about a week, then drop them. The demo's sample orders are
// older than that for most visitors, so this is a copy of what the demo escrow emitted when they
// were made. The transactions themselves are permanent: every line links to its own.
import { TESTNET } from '@ctp/core';

const DEMO = [
  [1, 'Cleared and paid', '17:24', 'e3221e2982a3b06cec84766eefd53b4caee762bdc6ebe8278099a739bcc661e3'],
  [1, 'Supplier approved the invoice', '17:24', 'e67246ae9713c89531276ed807fac21008369c8382a13931789b4d1adfc69eb0'],
  [1, 'Agent submitted the invoice', '17:24', 'bb28fb4d0e35d817e4186572bf85b3818e82a15ca7e8e2253595694d19bc8501'],
  [1, 'Count unsealed', '17:23', 'ccd89a7810f77acc3e80ac1f1396de9783955869d838ff376ba39f51997941e1'],
  [1, 'Count unsealed', '17:23', 'ffc751effeba7c34629a6f4c973dcd7a3b1634250280bf32e0980b9b384decb7'],
  [1, 'Count sealed', '17:23', '66914613ce04058a871e4bd1c87fa9f335c53d9f6ef93cabf18809dd1eff0157'],
  [3, 'Supplier accepted', '17:22', 'ff77c1c7ed17f7e9cc10056ac207cbd8b916878c9abaa5132314ca1397f1ac87'],
  [3, 'Order created, USDC locked', '17:22', '11248f77b802fdd01d9844a31c4d91dfaaec80807548d616ce926e42955e6835'],
  [2, 'Agent submitted the invoice', '17:22', 'c1f32e1dd53a3b1a7e58e428d026e0b9535bf25a1dc7694cf7b1c0c71d051441'],
  [2, 'Count unsealed', '17:22', '66be9e78798f3f3ba65b14f720113e70b84c89e81ca9e504261be2e4e4c337ff'],
  [2, 'Count unsealed', '17:22', '7e7e3965d875337ddfa7956bd8a06333c6b43d1fdc13bb21caaa096d2ae98e2a'],
  [2, 'Count sealed', '17:22', 'b50f728f4cfdc1b76dfce0b7afa35cd210b5aaa8c737f4af59cbdc9c81d910fb'],
  [2, 'Count sealed', '17:19', '69f211bf79eeb2715376432c038281458267ca6adc4d57347feea93fad32f838'],
  [2, 'Supplier accepted', '17:19', '40c8f4f863017bfbebe865270d7748a0098aa47fef4ee23db767cd37f84d716e'],
  [2, 'Order created, USDC locked', '17:19', '71614d8fbb12cb8b2270455ce3581dd3a54b39ae5e52cd6b30323df4fc252516'],
  [1, 'Count sealed', '17:19', '62d18405ee6e0b35af0ee89d299b7a233c154f7a77e07deb1a956a7ba3e6e2e6'],
  [1, 'Supplier accepted', '17:19', '309cd75b263b6679f4a42d62baf5d84c39c5bec4e24da9e15bfd821c822e68a2'],
  [1, 'Order created, USDC locked', '17:19', '13c13ff869fde7c0113308e5d4767a64587b9c86f25b14721658524ccfcc892b'],
  ...['Supplier registered', 'Agent listed', 'Signer listed', 'Signer listed', 'Signer listed'].map((w) => [null, w, '17:19', '9377952c24890f7a90bff3cb187e472e42752513839e0f0ae69667ea85695929']),
].map(([order_id, words, t, tx]) => ({ order_id, words, tx, at: `2026-12-23T${t}:00Z` }));

/** What the node still holds, newest first, then the saved lines it has already dropped. */
export function withHistory(escrow, live, keep = 30) {
  if (escrow !== TESTNET.escrow) return live;
  const held = new Set(live.map((e) => e.tx));
  return [...live, ...DEMO.filter((e) => !held.has(e.tx))].slice(0, keep);
}
