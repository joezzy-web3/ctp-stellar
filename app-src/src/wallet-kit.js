// Loaded only when a wallet is needed (it's large). Wallets, through Stellar Wallets Kit: Varial (extension and mobile), xBull, Lobstr, Hana,
// Albedo and any phone wallet over WalletConnect (Reown). Wallets only ever sign: the page never
// sees a key. Locked to testnet.
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk';
import { KitEventType, Networks, SwkAppLightTheme } from '@creit.tech/stellar-wallets-kit/types';
import { VarialModule } from '@creit.tech/stellar-wallets-kit/modules/varial';
import { xBullModule } from '@creit.tech/stellar-wallets-kit/modules/xbull';
import { LobstrModule } from '@creit.tech/stellar-wallets-kit/modules/lobstr';
import { HanaModule } from '@creit.tech/stellar-wallets-kit/modules/hana';
import { AlbedoModule } from '@creit.tech/stellar-wallets-kit/modules/albedo';
import { WalletConnectModule } from '@creit.tech/stellar-wallets-kit/modules/wallet-connect';
import { TESTNET } from '@ctp/core';

// The Reown (WalletConnect) project id is a public client id; its allowed domains are set in Reown.
const REOWN_PROJECT_ID = 'da34a9c60c78ab315ec54a938caa624c';

let started = false;
export function start() {
  if (started) return StellarWalletsKit;
  started = true;
  StellarWalletsKit.init({
    network: Networks.TESTNET,
    theme: SwkAppLightTheme,
    modules: [
      new VarialModule(),
      new xBullModule(),
      new LobstrModule(),
      new HanaModule(),
      new AlbedoModule(),
      new WalletConnectModule({
        projectId: REOWN_PROJECT_ID,
        metadata: {
          name: 'Clear to Pay',
          description: 'Escrow for purchase orders on Stellar: the agent asks, the contract decides.',
          url: typeof location !== 'undefined' ? location.origin : 'https://cleartopay-stellar.vercel.app',
          icons: ['https://cleartopay-stellar.vercel.app/assets/stellar_mark.png'],
        },
      }),
    ],
  });
  return StellarWalletsKit;
}
export { KitEventType };

