import { h } from 'preact';
import { useState } from 'preact/hooks';
import { Icon } from '../Icon';

const ESP_PHY_RATES = [
  '1m',
  '2m',
  '5.5m',
  '11m',
  '6m',
  '12m',
  '24m',
  '54m',
  'mcs0',
  'mcs7',
  'lr-512k',
  'lr-250k',
];

interface EspHardwareDrawerProps {
  isEspPdu: boolean;
  espChannel: number;
  setEspChannel: (v: number) => void;
  espPowerQdbm: number;
  setEspPowerQdbm: (v: number) => void;
  espPhyRate: string;
  setEspPhyRate: (v: string) => void;
  espLongRangeSelected: boolean;
  kissTxDelay: number;
  setKissTxDelay: (v: number) => void;
  asciiHwCmd: string;
  setAsciiHwCmd: (v: string) => void;
  onCallAction: (path: string, body?: any) => Promise<boolean>;
}

export function EspHardwareDrawer({
  isEspPdu,
  espChannel,
  setEspChannel,
  espPowerQdbm,
  setEspPowerQdbm,
  espPhyRate,
  setEspPhyRate,
  espLongRangeSelected,
  kissTxDelay,
  setKissTxDelay,
  asciiHwCmd,
  setAsciiHwCmd,
  onCallAction,
}: EspHardwareDrawerProps) {
  const [hwOpen, setHwOpen] = useState(false);

  return (
    <div class="pt-2 border-t border-slate-100 dark:border-slate-700">
      <button
        type="button"
        onClick={() => setHwOpen(!hwOpen)}
        class="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
      >
        {hwOpen
          ? '▾ Hide Quick TX / Channel Control (SetHardware)'
          : '▸ Quick TX / Channel Control (SetHardware)'}
      </button>

      {hwOpen && (
        <div class="mt-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-3 text-xs">
          {isEspPdu ? (
            <div class="space-y-3">
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label for="esp-channel-select" class="block text-[11px] font-semibold mb-1">
                    Channel (1-6)
                  </label>
                  <select
                    id="esp-channel-select"
                    value={espChannel}
                    onChange={(e) => setEspChannel(Number((e.target as HTMLSelectElement).value))}
                    class="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
                  >
                    {[1, 2, 3, 4, 5, 6].map((c) => (
                      <option key={c} value={c}>
                        Ch {c} ({2407 + c * 5} MHz)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label for="esp-power-range" class="block text-[11px] font-semibold mb-1">
                    TX Power ({(espPowerQdbm * 0.25).toFixed(1)} dBm)
                  </label>
                  <input
                    id="esp-power-range"
                    type="range"
                    min={8}
                    max={80}
                    step={4}
                    value={espPowerQdbm}
                    onInput={(e) => setEspPowerQdbm(Number((e.target as HTMLInputElement).value))}
                    class="w-full"
                  />
                </div>
                <div>
                  <label for="esp-phy-rate-select" class="block text-[11px] font-semibold mb-1">
                    PHY Rate
                  </label>
                  <select
                    id="esp-phy-rate-select"
                    value={espPhyRate}
                    onInput={(e) => setEspPhyRate((e.target as HTMLSelectElement).value)}
                    onChange={(e) => setEspPhyRate((e.target as HTMLSelectElement).value)}
                    class="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
                  >
                    {ESP_PHY_RATES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {espLongRangeSelected && (
                <p class="text-[11px] text-amber-700 dark:text-amber-300">
                  <Icon name="alert-triangle" size={14} className="mr-1" /> 802.11LR mode requires both peers to configure an <code>lr-*</code> rate.
                </p>
              )}
              <button
                type="button"
                onClick={() =>
                  onCallAction('hardware', {
                    mode: 'esp-pdu',
                    channel: espChannel,
                    tx_power_qdbm: espPowerQdbm,
                    phy_rate: espPhyRate,
                    refresh: true,
                  })
                }
                class="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
              >
                Apply ESP-PDU Hardware
              </button>
            </div>
          ) : (
            <div class="space-y-2">
              <div class="flex flex-wrap items-end gap-2">
                <div>
                  <label class="block text-[11px] font-semibold mb-1">
                    <span>TxDelay (10ms units)</span>
                    <input
                      type="number"
                      min={0}
                      max={255}
                      value={kissTxDelay}
                      onInput={(e) => {
                        const raw = (e.target as HTMLInputElement).value.trim();
                        if (!raw) return;
                        const n = Number(raw);
                        if (Number.isFinite(n)) setKissTxDelay(n);
                      }}
                      class="mt-1 block w-24 px-2 py-1 font-normal rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onCallAction('hardware', { mode: 'kiss-params', tx_delay: kissTxDelay })
                  }
                  class="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                >
                  Send KISS TxDelay
                </button>
              </div>
              <div class="flex gap-2">
                <input
                  type="text"
                  aria-label="ASCII SetHardware command"
                  value={asciiHwCmd}
                  onInput={(e) => setAsciiHwCmd((e.target as HTMLInputElement).value)}
                  placeholder="ASCII SetHardware (0x06) command..."
                  class="flex-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 font-mono"
                />
                <button
                  type="button"
                  onClick={() =>
                    onCallAction('hardware', { mode: 'ascii', command: asciiHwCmd })
                  }
                  class="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-600 font-semibold cursor-pointer"
                >
                  Send 0x06
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
