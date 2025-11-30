import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { useCredentialContext } from "@/lib/credential-context";
import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip, Cell } from "recharts";
import { useTheme } from "@/lib/theme-provider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLiquidationTimeDistribution } from "@/hooks/use-liquidation-time-distribution";
import { useLiquidationDayHourDistribution } from "@/hooks/use-liquidation-day-hour-distribution";
import { useMeanReversionAnalysis } from "@/hooks/use-mean-reversion-analysis";
import { useSyncedPreference } from "@/hooks/use-synced-preference";

export default function Stats() {
  const { selectedCredentialId } = useCredentialContext();
  const { theme } = useTheme();
  const [selectedAssets, setSelectedAssets] = useState<string[]>([]);
  const [showAllAssets, setShowAllAssets] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [meanReversionSymbol, setMeanReversionSymbol] = useSyncedPreference('meanReversionSymbol', "BTCUSDT");
  const [meanReversionInterval, setMeanReversionInterval] = useSyncedPreference('meanReversionInterval', "1h");

  // Fetch enabled trading strategies for mean reversion selector
  const { data: enabledStrategies } = useQuery<Array<{ symbol: string; enabled: boolean }>>({
    queryKey: ["trading-strategies", selectedCredentialId],
    queryFn: async () => {
      const params = selectedCredentialId ? `?credentialId=${selectedCredentialId}` : '';
      const res = await fetch(`/api/trading/strategies${params}`);
      if (!res.ok) throw new Error("Failed to fetch strategies");
      return res.json();
    },
    staleTime: 60000,
  });
  const enabledAssets = enabledStrategies?.filter(s => s.enabled).map(s => s.symbol) || [];

  // Chart colors based on theme
  const tooltipBg = theme === "light" ? "#ffffff" : "#18181b";
  const tooltipBorder = theme === "light" ? "#e4e4e7" : "#27272a";
  const tooltipColor = theme === "light" ? "#18181b" : "#fafafa";

  // Light mode uses black/white/gray instead of colors
  const isLight = theme === "light";
  const colors = {
    // Heatmap cells
    longLiq: isLight ? "rgba(0, 0, 0, 0.8)" : "rgba(239, 68, 68, 1)", // red -> black
    shortLiq: isLight ? "rgba(100, 100, 100, 0.6)" : "rgba(59, 130, 246, 1)", // blue -> gray
    balanced: isLight ? "rgba(0, 0, 0, 0.15)" : "rgba(163, 230, 53, 1)", // lime -> light gray
    // Mean reversion
    meanReversion: isLight ? "rgba(0, 0, 0, 0.7)" : "rgba(6, 182, 212, 1)", // cyan -> dark
    trend: isLight ? "rgba(150, 150, 150, 0.7)" : "rgba(251, 146, 60, 1)", // orange -> gray
    // Risk regime
    riskOff: isLight ? "rgba(0, 0, 0, 0.8)" : "rgba(168, 85, 247, 1)", // purple -> black
    riskOn: isLight ? "rgba(120, 120, 120, 0.6)" : "rgba(6, 182, 212, 1)", // cyan -> gray
    // Activity intensity
    activity: isLight ? "rgba(0, 0, 0, " : "rgba(163, 230, 53, ", // lime -> black (opacity appended)
    // Win rate
    longWins: isLight ? "rgba(0, 0, 0, " : "rgba(163, 230, 53, ", // lime -> black
    shortWins: isLight ? "rgba(100, 100, 100, " : "rgba(239, 68, 68, ", // red -> gray
    // Ratio line
    longRatio: isLight ? "rgb(0, 0, 0)" : "rgb(239, 68, 68)", // red -> black
    shortRatio: isLight ? "rgb(120, 120, 120)" : "rgb(59, 130, 246)", // blue -> gray
    // Empty/neutral
    empty: isLight ? "rgba(200, 200, 200, 0.3)" : "rgba(39, 39, 42, 0.3)",
    // Divider line
    dividerLong: isLight ? "rgb(0, 0, 0)" : "rgb(239, 68, 68)",
    dividerShort: isLight ? "rgb(100, 100, 100)" : "rgb(59, 130, 246)",
    // Text
    labelText: isLight ? "rgb(60, 60, 60)" : "rgb(161, 161, 170)",
    highlightText: isLight ? "rgb(0, 0, 0)" : "rgb(163, 230, 53)",
    // Current time border
    currentBorder: isLight ? "rgba(0, 0, 0, 0.8)" : "rgba(255, 255, 255, 1)",
    currentShadow: isLight ? "rgba(0, 0, 0, 0.3)" : "rgba(255, 255, 255, 0.5)",
  };

  // Fetch available assets for liquidation filtering
  const { data: assetCounts } = useQuery<Record<string, number>>({
    queryKey: ["liquidation-assets"],
    queryFn: async () => {
      const res = await fetch("/api/liquidations/counts-by-asset");
      if (!res.ok) throw new Error("Failed to fetch asset counts");
      return res.json();
    },
    refetchInterval: 60000,
  });

  // Fetch liquidation time distribution
  const { data: timeDistribution } = useLiquidationTimeDistribution(selectedAssets);

  // Fetch day-hour distribution for weekly heatmap
  const { data: dayHourDistribution } = useLiquidationDayHourDistribution(selectedAssets);

  // Fetch mean reversion analysis
  const { data: meanReversionData, isLoading: isLoadingMeanReversion } = useMeanReversionAnalysis(
    meanReversionSymbol,
    meanReversionInterval
  );

  // Fetch performance by hour (win rates for longs vs shorts)
  const { data: performanceByHour } = useQuery<{
    distribution: Array<{
      hour: number;
      long: { wins: number; losses: number; totalPnl: number; total: number; winRate: number };
      short: { wins: number; losses: number; totalPnl: number; total: number; winRate: number };
    }>;
    totalPositions: number;
    totalLongs: number;
    totalShorts: number;
  }>({
    queryKey: ["performance-by-hour", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/performance/by-hour?credentialId=${selectedCredentialId}`
        : "/api/trading/performance/by-hour";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch performance by hour");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 60000,
    placeholderData: keepPreviousData,
  });

  // Update current time every minute
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date());
    }, 60000);

    return () => clearInterval(interval);
  }, []);

  // Helper function to convert UTC hour to LA time (Pacific Time)
  const convertUTCtoLA = (utcHour: number): number => {
    const now = new Date();
    const month = now.getMonth();
    const isDST = month >= 2 && month < 10;
    const offset = isDST ? -7 : -8;

    let laHour = utcHour + offset;
    if (laHour < 0) laHour += 24;
    if (laHour >= 24) laHour -= 24;

    return laHour;
  };

  // Helper function to format hour in 12-hour format
  const formatHour12 = (hour: number): string => {
    if (hour === 0) return '12 AM';
    if (hour < 12) return `${hour} AM`;
    if (hour === 12) return '12 PM';
    return `${hour - 12} PM`;
  };

  // Get current LA hour
  const getCurrentLAHour = (): number => {
    const month = currentTime.getMonth();
    const isDST = month >= 2 && month < 10;
    const offset = isDST ? -7 : -8;

    let laHour = currentTime.getUTCHours() + offset;
    if (laHour < 0) laHour += 24;
    if (laHour >= 24) laHour -= 24;

    return laHour;
  };

  const currentLAHour = getCurrentLAHour();

  return (
    <div className="space-y-12 md:space-y-24">

      {/* Post-Liquidation Price Behavior - FIRST */}
      <section className="space-y-6">
        <div>
          <h3 className="text-lg font-semibold text-zinc-950 dark:text-zinc-50">
            Post-Liquidation Price Behavior
          </h3>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
            Historical analysis of price movement after liquidations (tracks until TP/SL hit, up to 2 hours)
          </p>
        </div>

        <MomentumAnalysisTable />
      </section>

      {/* Day of Week × Hour Heatmap - SECOND */}
      {dayHourDistribution && dayHourDistribution.distribution.length > 0 && (
        <section className="space-y-6">
          <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase text-center">
            Liquidations by Day of Week × Hour (LA Time)
          </h2>

          <div className="text-xs text-center text-zinc-600 mb-4">
            {dayHourDistribution.count.toLocaleString()} liquidations analyzed
            {selectedAssets.length > 0 && ` • ${selectedAssets.join(', ')}`}
          </div>

          {/* Heatmap grid */}
          {(() => {
            const laData = dayHourDistribution.distribution;
            const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

            const getUTCFromLA = (laDay: number, laHour: number) => {
              const utcHour = (laHour + 8) % 24;
              const utcDay = laHour >= 16 ? (laDay + 1) % 7 : laDay;
              return { utcDay, utcHour };
            };

            const laGrid = dayNames.map((name, laDay) => {
              const hours = Array.from({ length: 24 }, (_, laHour) => {
                const { utcDay, utcHour } = getUTCFromLA(laDay, laHour);
                const utcData = laData[utcDay]?.hours[utcHour] || { long: 0, short: 0, total: 0, hour: laHour };
                return { ...utcData, laHour };
              });
              return { day: laDay, dayName: name, hours };
            });

            const dayTotals = laGrid.map(dayData => dayData.hours.reduce((sum, h) => sum + h.total, 0));
            const maxDayTotal = Math.max(...dayTotals);
            const minDayTotal = Math.min(...dayTotals);
            const dayRange = maxDayTotal - minDayTotal;

            const getDayIntensity = (total: number) => {
              if (dayRange === 0) return 0.5;
              const normalized = (total - minDayTotal) / dayRange;
              return 0.1 + Math.pow(normalized, 1.5) * 0.9;
            };

            const now = new Date();
            const laTime = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
            const currentLADayLocal = laTime.getDay();
            const currentLAHourLocal = laTime.getHours();

            return (
              <div className="space-y-1">
                <div className="flex items-center gap-1">
                  <div className="w-16 text-xs text-zinc-600 text-right pr-2">Day (PT)</div>
                  <div className="flex-1 flex gap-0.5">
                    {Array.from({ length: 24 }, (_, laHour) => (
                      <div key={laHour} className="flex-1 text-[9px] text-zinc-600 text-center">
                        {laHour % 3 === 0 ? formatHour12(laHour).replace(' ', '') : ''}
                      </div>
                    ))}
                  </div>
                  <div className="w-12 text-xs text-zinc-600 text-center">Total</div>
                </div>

                {laGrid.map((dayData, dayIdx) => {
                  const dayTotal = dayTotals[dayIdx];
                  const dayIntensity = getDayIntensity(dayTotal);

                  return (
                    <div
                      key={dayData.day}
                      className="flex items-center gap-1 rounded px-1 -mx-1"
                      style={{ backgroundColor: isLight ? `rgba(0, 0, 0, ${dayIntensity * 0.08})` : `rgba(163, 230, 53, ${dayIntensity * 0.12})` }}
                    >
                      <div
                        className="w-16 text-xs text-right pr-2 font-mono"
                        style={{ color: isLight ? `rgba(0, 0, 0, ${0.4 + dayIntensity * 0.6})` : `rgba(163, 230, 53, ${dayIntensity})`, fontWeight: dayIntensity > 0.7 ? 600 : 400 }}
                      >
                        {dayData.dayName.slice(0, 3)}
                      </div>
                      <div className="flex-1 flex gap-0.5">
                        {dayData.hours.map((hourData) => {
                          const cellIntensity = dayHourDistribution.maxTotal > 0 ? hourData.total / dayHourDistribution.maxTotal : 0;
                          const boostedIntensity = cellIntensity * dayIntensity;
                          const longRatio = hourData.total > 0 ? hourData.long / hourData.total : 0.5;

                          let bgColor = isLight ? `rgba(200, 200, 200, ${0.05 + dayIntensity * 0.15})` : `rgba(39, 39, 42, ${0.05 + dayIntensity * 0.15})`;
                          let borderColor = 'transparent';

                          if (hourData.total > 0) {
                            if (longRatio > 0.55) {
                              bgColor = isLight ? `rgba(0, 0, 0, ${boostedIntensity})` : `rgba(239, 68, 68, ${boostedIntensity})`;
                              borderColor = isLight ? `rgba(0, 0, 0, ${0.15})` : `rgba(239, 68, 68, ${0.15})`;
                            } else if (longRatio < 0.45) {
                              bgColor = isLight ? `rgba(120, 120, 120, ${boostedIntensity})` : `rgba(59, 130, 246, ${boostedIntensity})`;
                              borderColor = isLight ? `rgba(120, 120, 120, ${0.15})` : `rgba(59, 130, 246, ${0.15})`;
                            } else {
                              bgColor = isLight ? `rgba(80, 80, 80, ${boostedIntensity})` : `rgba(163, 230, 53, ${boostedIntensity})`;
                            }
                          }

                          const laHour = hourData.laHour;
                          const isCurrentTime = dayData.day === currentLADayLocal && laHour === currentLAHourLocal;

                          return (
                            <div
                              key={hourData.hour}
                              className="flex-1 h-6 rounded-sm transition-all duration-300 hover:ring-1 hover:ring-white cursor-pointer relative group"
                              style={{
                                backgroundColor: bgColor,
                                border: isCurrentTime ? `2px solid ${isLight ? 'black' : 'white'}` : `1px solid ${borderColor}`,
                                boxShadow: isCurrentTime ? `0 0 8px ${isLight ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.5)'}` : 'none'
                              }}
                            >
                              <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-zinc-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                                {dayData.dayName} {formatHour12(laHour)} LA<br />
                                <span className="text-red-400">Long: {hourData.long}</span> |{' '}
                                <span className="text-blue-400">Short: {hourData.short}</span><br />
                                Total: {hourData.total}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="w-12 text-[10px] text-center font-mono" style={{ color: isLight ? `rgba(0, 0, 0, ${0.4 + dayIntensity * 0.6})` : `rgba(163, 230, 53, ${dayIntensity})` }}>
                        {dayTotal.toLocaleString()}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          <div className="flex items-center justify-center gap-6 text-xs text-zinc-600 mt-4">
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded" style={{ backgroundColor: isLight ? 'rgba(0, 0, 0, 0.6)' : 'rgba(239, 68, 68, 0.6)' }}></div>
              <span>More longs liquidated</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded" style={{ backgroundColor: isLight ? 'rgba(80, 80, 80, 0.6)' : 'rgba(163, 230, 53, 0.6)' }}></div>
              <span>Balanced</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded" style={{ backgroundColor: isLight ? 'rgba(150, 150, 150, 0.6)' : 'rgba(59, 130, 246, 0.6)' }}></div>
              <span>More shorts liquidated</span>
            </div>
          </div>
        </section>
      )}

      {/* Mean Reversion vs Trend Predictor - THIRD */}
      <section className="space-y-6">
        <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase text-center">
          Mean Reversion vs Trend Predictor
        </h2>

        <div className="flex items-center justify-center gap-4">
          <Select value={meanReversionSymbol} onValueChange={setMeanReversionSymbol}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value="ALL">ALL ASSETS</SelectItem>
              {enabledAssets && enabledAssets.length > 0 ? (
                enabledAssets.sort((a, b) => a.localeCompare(b)).map((asset) => (
                  <SelectItem key={asset} value={asset}>{asset.replace('USDT', '')}</SelectItem>
                ))
              ) : (
                <>
                  <SelectItem value="BTCUSDT">BTC</SelectItem>
                  <SelectItem value="ETHUSDT">ETH</SelectItem>
                  <SelectItem value="SOLUSDT">SOL</SelectItem>
                </>
              )}
            </SelectContent>
          </Select>

          <Select value={meanReversionInterval} onValueChange={setMeanReversionInterval}>
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1m">1m</SelectItem>
              <SelectItem value="3m">3m</SelectItem>
              <SelectItem value="5m">5m</SelectItem>
              <SelectItem value="15m">15m</SelectItem>
              <SelectItem value="1h">1h</SelectItem>
              <SelectItem value="4h">4h</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {isLoadingMeanReversion ? (
          <div className="text-center text-zinc-500">Loading analysis...</div>
        ) : meanReversionData && meanReversionData.distribution.length > 0 ? (
          <>
            <div className="text-xs text-center text-zinc-600 mb-4">
              {meanReversionData.count.toLocaleString()} candles analyzed •{' '}
              Overall: {(meanReversionData.overallMeanReversionRate * 100).toFixed(1)}% mean reversion
            </div>

            {(() => {
              const utcData = meanReversionData.distribution;
              const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

              const getUTCFromLA = (laDay: number, laHour: number) => {
                const utcHour = (laHour + 8) % 24;
                const utcDay = laHour >= 16 ? (laDay + 1) % 7 : laDay;
                return { utcDay, utcHour };
              };

              const laGrid = dayNames.map((name, laDay) => {
                const hours = Array.from({ length: 24 }, (_, laHour) => {
                  const { utcDay, utcHour } = getUTCFromLA(laDay, laHour);
                  const hourData = utcData[utcDay]?.hours[utcHour] || { meanReversion: 0, trend: 0, total: 0, meanReversionRate: 0.5, hour: laHour };
                  return { ...hourData, laHour };
                });
                return { day: laDay, dayName: name, hours };
              });

              const now = new Date();
              const laTime = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
              const currentLADayLocal = laTime.getDay();
              const currentLAHourLocal = laTime.getHours();

              return (
                <div className="space-y-1">
                  <div className="flex items-center gap-1">
                    <div className="w-16 text-xs text-zinc-600 text-right pr-2">Day (PT)</div>
                    <div className="flex-1 flex gap-0.5">
                      {Array.from({ length: 24 }, (_, laHour) => (
                        <div key={laHour} className="flex-1 text-[9px] text-zinc-600 text-center">
                          {laHour % 3 === 0 ? formatHour12(laHour).replace(' ', '') : ''}
                        </div>
                      ))}
                    </div>
                  </div>

                  {laGrid.map((dayData) => (
                    <div key={dayData.day} className="flex items-center gap-1">
                      <div className="w-16 text-xs text-zinc-500 text-right pr-2 font-mono">{dayData.dayName.slice(0, 3)}</div>
                      <div className="flex-1 flex gap-0.5">
                        {dayData.hours.map((hourData) => {
                          const rate = hourData.meanReversionRate;
                          const hasData = hourData.total > 0;
                          let bgColor = 'rgba(39, 39, 42, 0.3)';

                          if (hasData) {
                            if (rate > 0.55) {
                              const intensity = Math.min((rate - 0.5) * 4, 1);
                              bgColor = isLight ? `rgba(0, 0, 0, ${0.2 + intensity * 0.6})` : `rgba(6, 182, 212, ${0.2 + intensity * 0.6})`;
                            } else if (rate < 0.45) {
                              const intensity = Math.min((0.5 - rate) * 4, 1);
                              bgColor = isLight ? `rgba(150, 150, 150, ${0.2 + intensity * 0.6})` : `rgba(251, 146, 60, ${0.2 + intensity * 0.6})`;
                            } else {
                              bgColor = isLight ? 'rgba(100, 100, 100, 0.15)' : 'rgba(163, 230, 53, 0.15)';
                            }
                          }

                          const laHour = hourData.laHour;
                          const isCurrentTime = dayData.day === currentLADayLocal && laHour === currentLAHourLocal;

                          return (
                            <div
                              key={hourData.hour}
                              className="flex-1 h-6 rounded-sm transition-all duration-300 hover:ring-1 hover:ring-white cursor-pointer relative group"
                              style={{
                                backgroundColor: bgColor,
                                border: isCurrentTime ? `2px solid ${isLight ? 'black' : 'white'}` : 'none',
                                boxShadow: isCurrentTime ? `0 0 8px ${isLight ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.5)'}` : 'none'
                              }}
                            >
                              <div className={`absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 ${isLight ? 'bg-white border border-zinc-300 text-black' : 'bg-zinc-900 text-white'} text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10`}>
                                {dayData.dayName} {formatHour12(laHour)} LA<br />
                                <span className={isLight ? 'font-semibold' : 'text-cyan-400'}>Reversion: {hourData.meanReversion}</span> |{' '}
                                <span className={isLight ? 'text-zinc-500' : 'text-orange-400'}>Trend: {hourData.trend}</span><br />
                                Rate: {(rate * 100).toFixed(0)}% mean reversion
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}

            <div className="flex items-center justify-center gap-6 text-xs text-zinc-600 mt-4">
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 rounded" style={{ backgroundColor: isLight ? 'rgba(0, 0, 0, 0.6)' : 'rgba(6, 182, 212, 0.6)' }}></div>
                <span>Mean Reversion likely</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 rounded" style={{ backgroundColor: isLight ? 'rgba(100, 100, 100, 0.15)' : 'rgba(163, 230, 53, 0.15)' }}></div>
                <span>Balanced (50/50)</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 rounded" style={{ backgroundColor: isLight ? 'rgba(150, 150, 150, 0.6)' : 'rgba(251, 146, 60, 0.6)' }}></div>
                <span>Trend likely</span>
              </div>
            </div>

            <div className="text-xs text-center text-zinc-600 mt-2">
              <strong>{isLight ? 'Dark' : 'Cyan'}</strong> = Price tends to reverse • <strong>{isLight ? 'Gray' : 'Orange'}</strong> = Price tends to continue
            </div>
          </>
        ) : (
          <div className="text-center text-zinc-500">No data available</div>
        )}
      </section>

      {/* Liquidation Size Distribution by Time of Day - LAST */}
      {(timeDistribution && timeDistribution.distribution.length > 0) || assetCounts ? (
        <section className="space-y-6">
          <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase text-center">
            Liquidation Size Distribution by Time of Day (LA Time)
          </h2>

          {/* Asset Selector */}
          {assetCounts && Object.keys(assetCounts).length > 0 && (() => {
            const sortedAssets = Object.entries(assetCounts).sort((a, b) => b[1] - a[1]);
            const topAssets = sortedAssets.slice(0, 10);
            const remainingAssets = sortedAssets.slice(10);

            return (
              <div className="flex flex-col items-center gap-3">
                <div className="text-xs text-zinc-500">Filter by Asset</div>
                <div className="flex flex-wrap justify-center gap-2 px-4">
                  <button
                    onClick={() => setSelectedAssets([])}
                    className={`px-3 py-1.5 text-xs rounded transition-all ${
                      selectedAssets.length === 0
                        ? 'bg-lime-400 text-zinc-900 font-medium'
                        : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700'
                    }`}
                  >
                    All Assets
                  </button>
                  {topAssets.map(([asset, count]) => (
                    <button
                      key={asset}
                      onClick={() => {
                        if (selectedAssets.includes(asset)) {
                          setSelectedAssets(selectedAssets.filter(a => a !== asset));
                        } else {
                          setSelectedAssets([...selectedAssets, asset]);
                        }
                      }}
                      className={`px-3 py-1.5 text-xs rounded transition-all ${
                        selectedAssets.includes(asset)
                          ? 'bg-lime-400 text-zinc-900 font-medium'
                          : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700'
                      }`}
                    >
                      {asset} ({count})
                    </button>
                  ))}
                  {remainingAssets.length > 0 && (
                    <div className="relative">
                      <button
                        onClick={() => setShowAllAssets(!showAllAssets)}
                        className="px-3 py-1.5 text-xs rounded transition-all bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
                      >
                        {showAllAssets ? 'Show Less' : `+${remainingAssets.length} More`}
                      </button>
                      {showAllAssets && (
                        <div className="absolute top-full left-0 mt-2 bg-zinc-900 border border-zinc-800 rounded-lg shadow-xl z-50 max-h-96 overflow-y-auto p-2 min-w-[200px]">
                          <div className="flex flex-wrap gap-2">
                            {remainingAssets.map(([asset, count]) => (
                              <button
                                key={asset}
                                onClick={() => {
                                  if (selectedAssets.includes(asset)) {
                                    setSelectedAssets(selectedAssets.filter(a => a !== asset));
                                  } else {
                                    setSelectedAssets([...selectedAssets, asset]);
                                  }
                                }}
                                className={`px-3 py-1.5 text-xs rounded transition-all ${
                                  selectedAssets.includes(asset)
                                    ? 'bg-lime-400 text-zinc-900 font-medium'
                                    : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700'
                                }`}
                              >
                                {asset} ({count})
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {timeDistribution && timeDistribution.distribution.length > 0 && (
            <>
              <div className="text-xs text-center text-zinc-600 mb-4">
                {timeDistribution.count.toLocaleString()} liquidations analyzed
                {selectedAssets.length > 0 && ` • ${selectedAssets.join(', ')}`}
              </div>

              {/* Risk regime legend */}
              <div className={`flex items-center justify-center gap-6 text-xs text-zinc-500 mb-4 p-3 ${isLight ? 'bg-zinc-100' : 'bg-zinc-900/30'} rounded-lg flex-wrap`}>
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded border-2" style={{ borderColor: isLight ? 'rgb(0, 0, 0)' : 'rgb(168, 85, 247)' }}></div>
                  <span>Risk Off Hours (Large Liquidations)</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded border-2" style={{ borderColor: isLight ? 'rgb(120, 120, 120)' : 'rgb(6, 182, 212)' }}></div>
                  <span>Risk On Hours (Small Liquidations)</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded" style={{ boxShadow: isLight ? '0 0 0 2px rgba(0, 0, 0, 0.8)' : '0 0 0 2px rgba(163, 230, 53, 0.8)' }}></div>
                  <span className={`font-medium ${isLight ? 'text-black' : 'text-lime-400'}`}>Current Hour: {formatHour12(currentLAHour)} LA</span>
                </div>
              </div>

              {/* All hourly data rows with column highlight */}
              {/* Reorganize data by LA time order */}
              {(() => {
                // Create LA-sorted array: index 0 = LA hour 0, index 1 = LA hour 1, etc.
                const getLAHourData = (laHour: number) => {
                  // Convert LA hour to UTC hour to find the data
                  const utcHour = (laHour + 8) % 24; // PST offset
                  return timeDistribution.distribution.find(d => d.hour === utcHour) || timeDistribution.distribution[0];
                };

                const laSortedData = Array.from({ length: 24 }, (_, laHour) => ({
                  ...getLAHourData(laHour),
                  laHour
                }));

                return (
              <div className="relative">
                {/* Current hour column highlight spanning all rows */}
                {(() => {
                  // Current LA hour is now the direct index
                  const currentHourIndex = currentLAHour;
                  return (
                    <div
                      className="absolute top-0 bottom-0 pointer-events-none z-10"
                      style={{
                        left: `calc(96px + (100% - 96px) * ${currentHourIndex} / 24)`,
                        width: `calc((100% - 96px - 46px) / 24)`,
                        border: isLight ? '2px solid rgba(0, 0, 0, 0.6)' : '2px solid rgba(161, 161, 170, 0.6)',
                        borderRadius: '4px',
                      }}
                    />
                  );
                })()}

              {/* Win Rate by Hour - Long vs Short */}
              {performanceByHour && performanceByHour.distribution && (
                <div className="mb-6">
                  <div className="flex items-center gap-4">
                    <div className="text-xs text-zinc-500 w-20 text-right font-mono">
                      Win Rate
                    </div>
                    <div className="flex-1">
                      <div className="flex gap-0.5">
                        {Array.from({ length: 24 }, (_, laHour) => {
                          const utcHour = (laHour + 8) % 24;
                          const hourData = performanceByHour.distribution.find(d => d.hour === utcHour) || performanceByHour.distribution[0];
                          const formattedTime = formatHour12(laHour);
                          const isCurrentHour = laHour === currentLAHour;

                          const longWinRate = hourData.long.winRate;
                          const shortWinRate = hourData.short.winRate;
                          const longTotal = hourData.long.total;
                          const shortTotal = hourData.short.total;

                          // Determine which side wins more at this hour
                          let bgColor = 'rgba(39, 39, 42, 0.3)';
                          let borderColor = 'transparent';
                          let winnerText = 'No data';

                          if (longTotal > 0 || shortTotal > 0) {
                            if (longTotal >= 3 && shortTotal >= 3) {
                              // Both have enough data to compare
                              if (longWinRate > shortWinRate + 10) {
                                // Long clearly wins - green / black
                                const intensity = Math.min((longWinRate - shortWinRate) / 50, 1);
                                bgColor = isLight ? `rgba(0, 0, 0, ${intensity * 0.3})` : `rgba(163, 230, 53, ${intensity * 0.4})`;
                                borderColor = isLight ? `rgba(0, 0, 0, ${intensity})` : `rgba(163, 230, 53, ${intensity})`;
                                winnerText = `Long: ${longWinRate.toFixed(0)}%`;
                              } else if (shortWinRate > longWinRate + 10) {
                                // Short clearly wins - red / gray
                                const intensity = Math.min((shortWinRate - longWinRate) / 50, 1);
                                bgColor = isLight ? `rgba(120, 120, 120, ${intensity * 0.3})` : `rgba(239, 68, 68, ${intensity * 0.4})`;
                                borderColor = isLight ? `rgba(120, 120, 120, ${intensity})` : `rgba(239, 68, 68, ${intensity})`;
                                winnerText = `Short: ${shortWinRate.toFixed(0)}%`;
                              } else {
                                // Similar win rates
                                winnerText = 'Mixed';
                              }
                            } else if (longTotal >= 3) {
                              const intensity = Math.min(longWinRate / 100, 1);
                              bgColor = isLight ? `rgba(0, 0, 0, ${intensity * 0.2})` : `rgba(163, 230, 53, ${intensity * 0.3})`;
                              winnerText = `Long only: ${longWinRate.toFixed(0)}%`;
                            } else if (shortTotal >= 3) {
                              const intensity = Math.min(shortWinRate / 100, 1);
                              bgColor = isLight ? `rgba(120, 120, 120, ${intensity * 0.2})` : `rgba(239, 68, 68, ${intensity * 0.3})`;
                              winnerText = `Short only: ${shortWinRate.toFixed(0)}%`;
                            } else {
                              winnerText = 'Low data';
                            }
                          }

                          return (
                            <div
                              key={hourData.hour}
                              className="flex-1 h-8 rounded-sm transition-all duration-300 relative group cursor-pointer"
                              style={{
                                backgroundColor: bgColor,
                                border: `2px solid ${borderColor}`
                              }}
                              title={`${formattedTime}: ${winnerText}`}
                            >
                              {/* Tooltip */}
                              <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-zinc-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                                {formattedTime}<br />
                                <span className="text-lime-400">Long: {longWinRate.toFixed(0)}% ({hourData.long.wins}W/{hourData.long.losses}L)</span><br />
                                <span className="text-red-400">Short: {shortWinRate.toFixed(0)}% ({hourData.short.wins}W/{hourData.short.losses}L)</span><br />
                                <strong>{winnerText}</strong>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  {/* Legend for win rate */}
                  <div className="flex items-center justify-center gap-6 text-xs text-zinc-600 mt-2">
                    <div className="flex items-center gap-2">
                      <div className="w-3 h-3 rounded" style={{ backgroundColor: isLight ? 'rgba(0,0,0,0.3)' : 'rgba(163,230,53,0.4)', border: isLight ? '1px solid black' : '1px solid rgb(163,230,53)' }}></div>
                      <span>Long wins more</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-3 h-3 rounded" style={{ backgroundColor: isLight ? 'rgba(120,120,120,0.3)' : 'rgba(239,68,68,0.4)', border: isLight ? '1px solid rgb(120,120,120)' : '1px solid rgb(239,68,68)' }}></div>
                      <span>Short wins more</span>
                    </div>
                    <span className="text-zinc-500">
                      ({performanceByHour.totalPositions} positions: {performanceByHour.totalLongs}L / {performanceByHour.totalShorts}S)
                    </span>
                  </div>
                </div>
              )}

              {/* Risk Regime Indicator Row */}
              <div className="mb-6">
                <div className="flex items-center gap-4">
                  <div className="text-xs text-zinc-500 w-20 text-right font-mono">
                    Strategy
                  </div>
                  <div className="flex-1">
                    <div className="flex gap-0.5">
                      {laSortedData.map((hourData) => {
                        // Calculate large liquidation activity (top 30% percentiles: 70-100)
                        const largeLiqs = (hourData['70-80'].long + hourData['70-80'].short +
                          hourData['80-90'].long + hourData['80-90'].short +
                          hourData['90-100'].long + hourData['90-100'].short);

                        // Calculate small liquidation activity (bottom 50% percentiles: 0-50)
                        const smallLiqs = (hourData['0-10'].long + hourData['0-10'].short +
                          hourData['10-20'].long + hourData['10-20'].short +
                          hourData['20-30'].long + hourData['20-30'].short +
                          hourData['30-40'].long + hourData['30-40'].short +
                          hourData['40-50'].long + hourData['40-50'].short);

                        const totalLiqs = largeLiqs + smallLiqs;

                        // Calculate bias: positive = large bias, negative = small bias
                        const largeBias = totalLiqs > 0 ? (largeLiqs / totalLiqs) : 0;
                        const smallBias = totalLiqs > 0 ? (smallLiqs / totalLiqs) : 0;

                        // Determine regime (needs significant bias to qualify)
                        let borderColor = 'transparent';
                        let bgColor = isLight ? 'rgba(200, 200, 200, 0.3)' : 'rgba(39, 39, 42, 0.3)';

                        if (largeBias > 0.4 && largeLiqs > 10) {
                          // High risk regime - purple / black
                          const intensity = Math.min(largeBias * 1.5, 1);
                          borderColor = isLight ? `rgba(0, 0, 0, ${intensity})` : `rgba(168, 85, 247, ${intensity})`;
                          bgColor = isLight ? `rgba(0, 0, 0, ${intensity * 0.2})` : `rgba(168, 85, 247, ${intensity * 0.3})`;
                        } else if (smallBias > 0.65 && smallLiqs > 10) {
                          // Low risk regime - cyan / gray
                          const intensity = Math.min(smallBias * 1.2, 1);
                          borderColor = isLight ? `rgba(120, 120, 120, ${intensity})` : `rgba(6, 182, 212, ${intensity})`;
                          bgColor = isLight ? `rgba(120, 120, 120, ${intensity * 0.2})` : `rgba(6, 182, 212, ${intensity * 0.3})`;
                        }

                        const laHour = hourData.laHour;
                        const formattedTime = formatHour12(laHour);
                        const isCurrentHour = laHour === currentLAHour;

                        return (
                          <div
                            key={hourData.hour}
                            className="flex-1 h-8 rounded-sm transition-all duration-300 relative group cursor-pointer"
                            style={{
                              backgroundColor: bgColor,
                              border: `2px solid ${borderColor}`
                            }}
                            title={`${formattedTime}${isCurrentHour ? ' (NOW)' : ''}: ${largeBias > 0.4 ? 'Risk Off' : smallBias > 0.65 ? 'Risk On' : 'Mixed'}`}
                          >
                            {/* Tooltip */}
                            <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-zinc-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                              {formattedTime}<br />
                              Large: {largeLiqs} ({(largeBias * 100).toFixed(0)}%)<br />
                              Small: {smallLiqs} ({(smallBias * 100).toFixed(0)}%)<br />
                              <strong>{largeBias > 0.4 ? '🛑 RISK OFF' : smallBias > 0.65 ? '✅ RISK ON' : '➖ Mixed'}</strong>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Long/Short Liquidation Ratio Line */}
              <div className="mb-8 mt-6">
                <div className="flex items-center gap-4">
                  <div className="text-xs text-zinc-500 w-20 text-right font-mono">
                    Liq Ratio
                  </div>
                  <div className="flex-1 relative h-16">
                    {/* Background grid */}
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full h-px bg-zinc-800" />
                    </div>

                    {/* Ratio line with SVG */}
                    <svg className="absolute inset-0 w-full h-full" preserveAspectRatio="none">
                      <defs>
                        <linearGradient id="ratioGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                          {laSortedData.map((hourData, idx) => {
                            // Calculate total longs and shorts for this hour across all buckets
                            let totalLongs = 0;
                            let totalShorts = 0;

                            (['0-10', '10-20', '20-30', '30-40', '40-50', '50-60', '60-70', '70-80', '80-90', '90-100'] as const).forEach(bucket => {
                              const data = hourData[bucket];
                              totalLongs += data.long;
                              totalShorts += data.short;
                            });

                            const total = totalLongs + totalShorts;
                            const longRatio = total > 0 ? totalLongs / total : 0.5;

                            // Red/black if more longs, blue/gray if more shorts
                            const color = longRatio > 0.5
                              ? (isLight ? `rgb(0, 0, 0)` : `rgb(239, 68, 68)`)
                              : (isLight ? `rgb(120, 120, 120)` : `rgb(59, 130, 246)`);

                            // Center each stop in its column
                            const position = ((idx + 0.5) / laSortedData.length) * 100;

                            return (
                              <stop key={idx} offset={`${position}%`} stopColor={color} />
                            );
                          })}
                        </linearGradient>
                      </defs>

                      <polyline
                        points={laSortedData.map((hourData, idx) => {
                          // Calculate total longs and shorts for this hour across all buckets
                          let totalLongs = 0;
                          let totalShorts = 0;

                          (['0-10', '10-20', '20-30', '30-40', '40-50', '50-60', '60-70', '70-80', '80-90', '90-100'] as const).forEach(bucket => {
                            const data = hourData[bucket];
                            totalLongs += data.long;
                            totalShorts += data.short;
                          });

                          const total = totalLongs + totalShorts;
                          const longRatio = total > 0 ? totalLongs / total : 0.5;

                          // Map ratio to y position: 50% ratio = middle, 100% = top, 0% = bottom
                          const yPercent = (1 - longRatio) * 100;
                          // Center each point in its column
                          const xPercent = ((idx + 0.5) / laSortedData.length) * 100;

                          return `${xPercent},${yPercent}`;
                        }).join(' ')}
                        fill="none"
                        stroke="url(#ratioGradient)"
                        strokeWidth="2"
                        vectorEffect="non-scaling-stroke"
                      />

                      {/* Data points */}
                      {laSortedData.map((hourData, idx) => {
                        let totalLongs = 0;
                        let totalShorts = 0;

                        (['0-10', '10-20', '20-30', '30-40', '40-50', '50-60', '60-70', '70-80', '80-90', '90-100'] as const).forEach(bucket => {
                          const data = hourData[bucket];
                          totalLongs += data.long;
                          totalShorts += data.short;
                        });

                        const total = totalLongs + totalShorts;
                        const longRatio = total > 0 ? totalLongs / total : 0.5;
                        const yPercent = (1 - longRatio) * 100;
                        // Center each point in its column
                        const xPercent = ((idx + 0.5) / laSortedData.length) * 100;

                        const laHour = hourData.laHour;
                        const isCurrentHour = laHour === currentLAHour;

                        const color = longRatio > 0.5 ? (isLight ? 'rgb(0, 0, 0)' : 'rgb(239, 68, 68)') : (isLight ? 'rgb(120, 120, 120)' : 'rgb(59, 130, 246)');

                        return (
                          <circle
                            key={idx}
                            cx={`${xPercent}%`}
                            cy={`${yPercent}%`}
                            r="2"
                            fill={color}
                            stroke="none"
                            strokeWidth="0"
                            className="transition-all duration-300"
                          >
                            <title>
                              {formatHour12(laHour)}: {(longRatio * 100).toFixed(1)}% Long / {((1 - longRatio) * 100).toFixed(1)}% Short
                              {'\n'}Long: {totalLongs} | Short: {totalShorts}
                            </title>
                          </circle>
                        );
                      })}
                    </svg>

                    {/* Labels */}
                    <div className={`absolute left-0 top-0 text-[10px] ${isLight ? 'text-black font-medium' : 'text-red-400'} -translate-y-full`}>100% Long</div>
                    <div className={`absolute left-0 bottom-0 text-[10px] ${isLight ? 'text-zinc-500' : 'text-blue-400'} translate-y-full`}>100% Short</div>
                    <div className="absolute left-0 top-1/2 text-[10px] text-zinc-600 -translate-y-1/2">50/50</div>
                  </div>
                </div>
              </div>

          {/* Percentile buckets as rows with long/short split */}
          <div className="space-y-4">
            {['90-100', '80-90', '70-80', '60-70', '50-60', '40-50', '30-40', '20-30', '10-20', '0-10'].map((bucket) => {
              // Prepare data for this percentile bucket across all hours - sorted by LA time
              const bucketData = laSortedData.map(hourData => {
                const data = hourData[bucket as keyof typeof hourData] as { long: number; short: number };
                return {
                  hour: hourData.hour,
                  laHour: hourData.laHour,
                  long: data.long,
                  short: data.short,
                  total: data.long + data.short,
                };
              });

              const maxCount = Math.max(...bucketData.map(d => d.total));

              return (
                <div key={bucket} className="space-y-2">
                  <div className="flex items-center gap-4">
                    <div className="text-xs text-zinc-500 w-20 text-right font-mono">
                      {bucket}%
                    </div>
                    <div className="flex-1">
                      <div className="flex gap-0.5">
                        {bucketData.map((data) => {
                          const laHour = data.laHour;
                          const formattedTime = formatHour12(laHour);
                          const isCurrentHour = laHour === currentLAHour;

                          // Calculate the percentage of each side
                          const longPercent = data.total > 0 ? (data.long / data.total) * 100 : 50;
                          const shortPercent = 100 - longPercent;

                          // Calculate intensity for overall brightness
                          const intensity = maxCount > 0 ? data.total / maxCount : 0;

                          // Line color based on which side dominates
                          const lineColor = longPercent > 50
                            ? (isLight ? 'rgb(0, 0, 0)' : 'rgb(239, 68, 68)')
                            : (isLight ? 'rgb(120, 120, 120)' : 'rgb(59, 130, 246)');

                          return (
                            <div
                              key={data.hour}
                              className={`flex-1 h-6 rounded-sm transition-all duration-300 hover:ring-1 ${isLight ? 'hover:ring-black' : 'hover:ring-lime-400'} cursor-pointer relative group`}
                              style={{
                                backgroundColor: intensity > 0
                                  ? (isLight ? `rgba(0, 0, 0, ${0.1 + intensity * 0.5})` : `rgba(163, 230, 53, ${0.2 + intensity * 0.8})`)
                                  : (isLight ? 'rgba(200, 200, 200, 0.3)' : 'rgba(39, 39, 42, 0.3)')
                              }}
                              title={`${formattedTime}${isCurrentHour ? ' (NOW)' : ''}\nLong: ${data.long} | Short: ${data.short}`}
                            >
                              {/* Vertical divider line showing long/short ratio */}
                              {data.total > 0 && (
                                <div
                                  className="absolute top-0 bottom-0 w-0.5 transition-all duration-300"
                                  style={{
                                    left: `${shortPercent}%`,
                                    backgroundColor: lineColor,
                                    opacity: 0.9
                                  }}
                                />
                              )}

                              {/* Tooltip on hover */}
                              <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-zinc-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                                {formattedTime}<br />
                                <span className="text-red-400">Long: {data.long}</span> | <span className="text-blue-400">Short: {data.short}</span><br />
                                Total: {data.total}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Hour labels */}
          <div className="flex items-center gap-4 mt-2">
            <div className="w-20"></div>
            <div className="flex-1 flex gap-0.5 text-[10px] text-zinc-600">
              {laSortedData.map((hourData, idx) => {
                const laHour = hourData.laHour;
                // Only show label every 3 hours to avoid crowding
                const showLabel = idx % 3 === 0;
                return (
                  <div key={laHour} className="flex-1 text-center">
                    {showLabel ? formatHour12(laHour) : ''}
                  </div>
                );
              })}
            </div>
          </div>
              </div>
                );
              })()}

          {/* Legend */}
          <div className="space-y-3 mt-6">
            <div className="flex items-center justify-center gap-6 text-xs text-zinc-600">
              <div className="flex items-center gap-2">
                <div className="w-6 h-4 rounded relative" style={{ backgroundColor: isLight ? 'rgba(0, 0, 0, 0.4)' : 'rgba(163, 230, 53, 0.6)' }}>
                  <div className="absolute top-0 bottom-0 w-0.5" style={{ left: '70%', backgroundColor: isLight ? 'black' : 'rgb(239, 68, 68)' }}></div>
                </div>
                <span>{isLight ? 'Dark' : 'Red'} line = More longs liquidated</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-6 h-4 rounded relative" style={{ backgroundColor: isLight ? 'rgba(0, 0, 0, 0.4)' : 'rgba(163, 230, 53, 0.6)' }}>
                  <div className="absolute top-0 bottom-0 w-0.5" style={{ left: '30%', backgroundColor: isLight ? 'rgb(120, 120, 120)' : 'rgb(59, 130, 246)' }}></div>
                </div>
                <span>{isLight ? 'Gray' : 'Blue'} line = More shorts liquidated</span>
              </div>
            </div>
            <div className="flex items-center justify-center gap-4 text-xs text-zinc-600">
              <span>Less frequent</span>
              <div className="flex gap-1">
                {[0.2, 0.4, 0.6, 0.8, 1.0].map((intensity) => (
                  <div
                    key={intensity}
                    className="w-6 h-4 rounded"
                    style={{ backgroundColor: isLight ? `rgba(0, 0, 0, ${intensity * 0.6})` : `rgba(163, 230, 53, ${intensity})` }}
                  />
                ))}
              </div>
              <span>More frequent</span>
            </div>
          </div>

          {/* Percentile thresholds reference */}
          <div className={`mt-6 p-4 ${isLight ? 'bg-zinc-100' : 'bg-zinc-900/30'} rounded-lg`}>
            <div className="text-xs text-zinc-500 mb-2 text-center">Size Thresholds (USD)</div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs font-mono">
              <div className="text-center">
                <div className="text-zinc-600">10th</div>
                <div className="text-zinc-400">${timeDistribution.percentileThresholds.p10.toFixed(0)}</div>
              </div>
              <div className="text-center">
                <div className="text-zinc-600">30th</div>
                <div className="text-zinc-400">${timeDistribution.percentileThresholds.p30.toFixed(0)}</div>
              </div>
              <div className="text-center">
                <div className="text-zinc-600">50th</div>
                <div className="text-zinc-400">${timeDistribution.percentileThresholds.p50.toFixed(0)}</div>
              </div>
              <div className="text-center">
                <div className="text-zinc-600">70th</div>
                <div className="text-zinc-400">${timeDistribution.percentileThresholds.p70.toFixed(0)}</div>
              </div>
              <div className="text-center">
                <div className="text-zinc-600">90th</div>
                <div className="text-zinc-400">${timeDistribution.percentileThresholds.p90.toFixed(0)}</div>
              </div>
            </div>
          </div>
            </>
          )}
        </section>
      ) : null}

    </div>
  );
}

// Per-asset override type
type AssetOverride = { tp: number; sl: number };

// Cache status bar with background analysis trigger
function CacheStatusBar({ isLight, selectedAssets }: { isLight: boolean; selectedAssets: string[] }) {
  const [status, setStatus] = useState<{ analyzed: number; total: number; currentSymbol: string; isRunning: boolean } | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  // Poll background analysis status
  useEffect(() => {
    const pollStatus = async () => {
      try {
        const res = await fetch('/api/liquidations/background-analysis/status');
        if (res.ok) {
          const data = await res.json();
          setStatus(data);
        }
      } catch {}
    };

    pollStatus();
    const interval = setInterval(pollStatus, 1000);
    return () => clearInterval(interval);
  }, []);

  const startBackgroundAnalysis = async () => {
    setIsStarting(true);
    try {
      await fetch('/api/liquidations/analyze-uncached', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prioritySymbols: selectedAssets })
      });
    } catch {}
    setIsStarting(false);
  };

  if (!status) return null;

  const percent = status.total > 0 ? Math.round((status.analyzed / status.total) * 100) : 0;

  return (
    <div className={`flex items-center justify-between gap-4 p-3 rounded-lg mb-4 ${isLight ? 'bg-zinc-100' : 'bg-zinc-800/50'}`}>
      <div className="flex items-center gap-3 flex-1">
        {status.isRunning ? (
          <>
            <div className={`w-32 h-2 rounded-full ${isLight ? 'bg-zinc-200' : 'bg-zinc-700'} overflow-hidden`}>
              <div
                className={`h-full transition-all duration-300 ${isLight ? 'bg-blue-500' : 'bg-cyan-500'}`}
                style={{ width: `${percent}%` }}
              />
            </div>
            <span className="text-xs text-zinc-500">
              Building cache: {status.analyzed}/{status.total} ({percent}%)
              {status.currentSymbol && ` - ${status.currentSymbol.replace('USDT', '')}`}
            </span>
          </>
        ) : (
          <span className="text-xs text-zinc-500">
            {status.total > 0
              ? `Cache: ${status.analyzed}/${status.total} liquidations analyzed`
              : 'No analysis data cached yet'}
          </span>
        )}
      </div>
      {!status.isRunning && (
        <button
          onClick={startBackgroundAnalysis}
          disabled={isStarting}
          className={`px-3 py-1 text-xs rounded ${
            isLight
              ? 'bg-zinc-200 hover:bg-zinc-300 text-zinc-700'
              : 'bg-zinc-700 hover:bg-zinc-600 text-zinc-200'
          } disabled:opacity-50`}
        >
          {isStarting ? 'Starting...' : 'Build Cache'}
        </button>
      )}
    </div>
  );
}

// Loading progress component that polls the server for analysis progress
function LoadingProgress({ selectedAssets, isLight }: { selectedAssets: string[]; isLight: boolean }) {
  const [progress, setProgress] = useState({ current: 0, total: 0, currentAsset: '', isRunning: false });

  useEffect(() => {
    const pollProgress = async () => {
      try {
        const res = await fetch('/api/liquidations/momentum-analysis/progress');
        if (res.ok) {
          const data = await res.json();
          setProgress(data);
        }
      } catch {
        // Ignore polling errors
      }
    };

    // Poll every 500ms while loading
    pollProgress();
    const interval = setInterval(pollProgress, 500);
    return () => clearInterval(interval);
  }, []);

  const percent = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

  return (
    <div className="text-center space-y-2">
      <div className="text-zinc-500">
        {selectedAssets.length === 0
          ? 'Analyzing top 30 assets...'
          : `Analyzing ${selectedAssets.join(', ')}...`}
      </div>
      {progress.isRunning && progress.total > 0 && (
        <>
          <div className="flex items-center justify-center gap-3">
            <div className={`w-48 h-2 rounded-full ${isLight ? 'bg-zinc-200' : 'bg-zinc-700'} overflow-hidden`}>
              <div
                className={`h-full transition-all duration-300 ${isLight ? 'bg-zinc-600' : 'bg-cyan-500'}`}
                style={{ width: `${percent}%` }}
              />
            </div>
            <span className="text-sm font-mono text-zinc-500">{percent}%</span>
          </div>
          <div className="text-xs text-zinc-500">
            {progress.currentAsset && `Processing ${progress.currentAsset.replace('USDT', '')}...`}
            {' '}({progress.current}/{progress.total} assets)
          </div>
        </>
      )}
    </div>
  );
}

// Individual asset card with its own TP/SL controls and data fetching
function AssetBehaviorCard({
  symbol,
  isTraded,
  minPercentile,
  daysBack,
  tpValue,
  slValue,
  onUpdateTP,
  onUpdateSL,
  onCopyTPToAll,
  onCopySLToAll,
  isLight
}: {
  symbol: string;
  isTraded: boolean;
  minPercentile: number;
  daysBack: number;
  tpValue: number;
  slValue: number;
  onUpdateTP: (value: number) => void;
  onUpdateSL: (value: number) => void;
  onCopyTPToAll: (value: number) => void;
  onCopySLToAll: (value: number) => void;
  isLight: boolean;
}) {
  const effectiveTP = tpValue;
  const effectiveSL = slValue;

  // Fetch behavior data for this specific asset with its TP/SL settings
  const { data, isLoading } = useQuery({
    queryKey: ["asset-behavior-card", symbol, effectiveTP, effectiveSL, minPercentile, daysBack],
    queryFn: async () => {
      const params = new URLSearchParams({
        minPercentile: minPercentile.toString(),
        threshold: effectiveTP.toString(),
        stopLoss: effectiveSL.toString()
      });
      if (daysBack > 0) {
        params.append('daysBack', daysBack.toString());
      }
      const res = await fetch(`/api/liquidations/asset-behavior/${symbol}?${params}`);
      if (!res.ok) throw new Error("Failed to fetch behavior data");
      return res.json();
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });

  const shortCont = parseFloat(data?.shortLiquidations?.continuationPercent) || 0;
  const shortRev = parseFloat(data?.shortLiquidations?.reversalPercent) || 0;
  const longCont = parseFloat(data?.longLiquidations?.continuationPercent) || 0;
  const longRev = parseFloat(data?.longLiquidations?.reversalPercent) || 0;
  const shortTotal = data?.shortLiquidations?.total || 0;
  const longTotal = data?.longLiquidations?.total || 0;
  const shortSL = parseFloat(data?.shortLiquidations?.stopLossPercent) || 0;
  const longSL = parseFloat(data?.longLiquidations?.stopLossPercent) || 0;
  const avgSL = (shortTotal + longTotal) > 0
    ? ((shortSL * shortTotal + longSL * longTotal) / (shortTotal + longTotal))
    : 0;

  const avgReversal = (shortRev + longRev) / 2;
  const avgContinuation = (shortCont + longCont) / 2;
  const isStrongReversal = avgReversal > 65;
  const isStrongContinuation = avgContinuation > 45;

  return (
    <div
      className={`relative p-3 rounded-lg border transition-all ${
        isStrongReversal
          ? (isLight ? 'border-black/50 bg-black/5' : 'border-cyan-500/50 bg-cyan-500/5')
          : isStrongContinuation
            ? (isLight ? 'border-zinc-400/50 bg-zinc-200/50' : 'border-amber-500/50 bg-amber-500/5')
            : (isLight ? 'border-zinc-300 bg-zinc-50' : 'border-zinc-700 bg-zinc-900/50')
      }`}
    >
      {/* Asset Symbol */}
      <div className={`text-sm font-bold ${isLight ? 'text-zinc-900' : 'text-zinc-100'} mb-2 flex items-center justify-between`}>
        <span>{symbol.replace('USDT', '')}</span>
        {isTraded && (
          <span className={`w-1.5 h-1.5 rounded-full ${isLight ? 'bg-black' : 'bg-lime-400'}`} title="Trading enabled"></span>
        )}
      </div>

      {/* TP/SL Inputs */}
      <div className="flex gap-1 mb-2">
        <div className="flex-1">
          <div className="flex items-center justify-between">
            <label className="text-[8px] text-zinc-500">TP%</label>
            <button
              onClick={() => onCopyTPToAll(effectiveTP)}
              className="text-[8px] text-blue-400 hover:text-blue-300"
              title="Copy TP% to all assets"
            >
              →all
            </button>
          </div>
          <input
            type="number"
            min="0.01"
            max="10"
            step="0.01"
            value={effectiveTP}
            onChange={(e) => {
              const val = parseFloat(e.target.value);
              if (!isNaN(val) && val > 0) onUpdateTP(val);
            }}
            className={`w-full px-1 py-0.5 text-[10px] rounded border ${
              isLight ? 'bg-white border-zinc-300' : 'bg-zinc-800 border-zinc-600'
            }`}
          />
        </div>
        <div className="flex-1">
          <div className="flex items-center justify-between">
            <label className="text-[8px] text-zinc-500">SL%</label>
            <button
              onClick={() => onCopySLToAll(effectiveSL)}
              className="text-[8px] text-blue-400 hover:text-blue-300"
              title="Copy SL% to all assets"
            >
              →all
            </button>
          </div>
          <input
            type="number"
            min="0"
            max="20"
            step="0.01"
            value={effectiveSL}
            onChange={(e) => {
              const val = parseFloat(e.target.value);
              if (!isNaN(val) && val >= 0) onUpdateSL(val);
            }}
            className={`w-full px-1 py-0.5 text-[10px] rounded border ${
              isLight ? 'bg-white border-zinc-300' : 'bg-zinc-800 border-zinc-600'
            }`}
          />
        </div>
      </div>

      {isLoading ? (
        <div className="text-[9px] text-zinc-500 text-center py-2">Loading...</div>
      ) : (
        <>
          {/* After SHORT liquidations */}
          <div className="mb-2">
            <div className="text-[10px] text-zinc-500 mb-1 flex justify-between">
              <span>SHORT liq</span>
              <span className="text-zinc-600">{shortTotal}</span>
            </div>
            {shortTotal > 0 ? (
              <div className={`h-4 rounded overflow-hidden flex ${isLight ? 'bg-zinc-200' : 'bg-zinc-800'}`}>
                <div
                  className="h-full flex items-center justify-center transition-all"
                  style={{ width: `${shortCont}%`, backgroundColor: isLight ? 'rgb(120, 120, 120)' : 'rgb(245, 158, 11)' }}
                >
                  {shortCont >= 20 && (
                    <span className={`text-[9px] font-bold ${isLight ? 'text-white' : 'text-zinc-900'}`}>{shortCont.toFixed(0)}</span>
                  )}
                </div>
                <div
                  className="h-full flex items-center justify-center transition-all"
                  style={{ width: `${shortRev}%`, backgroundColor: isLight ? 'rgb(0, 0, 0)' : 'rgb(6, 182, 212)' }}
                >
                  {shortRev >= 20 && (
                    <span className={`text-[9px] font-bold ${isLight ? 'text-white' : 'text-zinc-900'}`}>{shortRev.toFixed(0)}</span>
                  )}
                </div>
              </div>
            ) : (
              <div className={`h-4 rounded ${isLight ? 'bg-zinc-200' : 'bg-zinc-800'} flex items-center justify-center`}>
                <span className="text-[9px] text-zinc-600">—</span>
              </div>
            )}
          </div>

          {/* After LONG liquidations */}
          <div>
            <div className="text-[10px] text-zinc-500 mb-1 flex justify-between">
              <span>LONG liq</span>
              <span className="text-zinc-600">{longTotal}</span>
            </div>
            {longTotal > 0 ? (
              <div className={`h-4 rounded overflow-hidden flex ${isLight ? 'bg-zinc-200' : 'bg-zinc-800'}`}>
                <div
                  className="h-full flex items-center justify-center transition-all"
                  style={{ width: `${longCont}%`, backgroundColor: isLight ? 'rgb(120, 120, 120)' : 'rgb(245, 158, 11)' }}
                >
                  {longCont >= 20 && (
                    <span className={`text-[9px] font-bold ${isLight ? 'text-white' : 'text-zinc-900'}`}>{longCont.toFixed(0)}</span>
                  )}
                </div>
                <div
                  className="h-full flex items-center justify-center transition-all"
                  style={{ width: `${longRev}%`, backgroundColor: isLight ? 'rgb(0, 0, 0)' : 'rgb(6, 182, 212)' }}
                >
                  {longRev >= 20 && (
                    <span className={`text-[9px] font-bold ${isLight ? 'text-white' : 'text-zinc-900'}`}>{longRev.toFixed(0)}</span>
                  )}
                </div>
              </div>
            ) : (
              <div className={`h-4 rounded ${isLight ? 'bg-zinc-200' : 'bg-zinc-800'} flex items-center justify-center`}>
                <span className="text-[9px] text-zinc-600">—</span>
              </div>
            )}
          </div>

          {/* Stop Loss indicator */}
          {effectiveSL > 0 && (shortTotal > 0 || longTotal > 0) && (
            <div className="mt-2 pt-2 border-t border-zinc-200 dark:border-zinc-700">
              <div className="flex justify-between items-center">
                <span className="text-[9px] text-zinc-500">SL Hit</span>
                <span className={`text-[10px] font-bold ${
                  avgSL > 50 ? 'text-red-500' : avgSL > 30 ? 'text-amber-500' : 'text-green-500'
                }`}>
                  {avgSL.toFixed(1)}%
                </span>
              </div>
              <div className="text-[8px] text-zinc-600 flex justify-between">
                <span>L:{longSL.toFixed(0)}%</span>
                <span>S:{shortSL.toFixed(0)}%</span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function MomentumAnalysisTable() {
  const { selectedCredentialId } = useCredentialContext();
  const { theme } = useTheme();
  const isLight = theme === "light";
  // Use synced preferences for cross-environment consistency
  // Fixed defaults for initial asset list fetch (individual cards have their own TP/SL)
  const defaultThreshold = 0.2;
  const defaultStopLoss = 0;
  const [selectedAssets, setSelectedAssets] = useSyncedPreference<string[]>('momentumSelectedAssets', []);
  const [minPercentile, setMinPercentile] = useSyncedPreference('momentumMinPercentile', 0);
  const [maxPercentile, setMaxPercentile] = useSyncedPreference('momentumMaxPercentile', 100);
  const [daysBack, setDaysBack] = useSyncedPreference('momentumDaysBack', 0); // 0 = all time
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [assetSearch, setAssetSearch] = useState("");
  // Per-asset TP/SL values for sandbox testing (defaults: TP=0.2, SL=0)
  const [assetSettings, setAssetSettings] = useSyncedPreference<Record<string, AssetOverride>>('momentumAssetSettings', {});

  // Get TP/SL values for an asset (with defaults)
  const getAssetTP = (symbol: string) => assetSettings[symbol]?.tp ?? 0.2;
  const getAssetSL = (symbol: string) => assetSettings[symbol]?.sl ?? 0;

  // Update a single asset's TP or SL
  const updateAssetTP = (symbol: string, value: number) => {
    const newSettings = {
      ...assetSettings,
      [symbol]: {
        tp: value,
        sl: assetSettings[symbol]?.sl ?? 0
      }
    };
    setAssetSettings(newSettings);
  };

  const updateAssetSL = (symbol: string, value: number) => {
    const newSettings = {
      ...assetSettings,
      [symbol]: {
        tp: assetSettings[symbol]?.tp ?? 0.2,
        sl: value
      }
    };
    setAssetSettings(newSettings);
  };

  // Copy TP to all visible assets
  const copyTPToAll = (value: number, assets: string[]) => {
    const newSettings = { ...assetSettings };
    for (const symbol of assets) {
      newSettings[symbol] = {
        tp: value,
        sl: newSettings[symbol]?.sl ?? 0
      };
    }
    setAssetSettings(newSettings);
  };

  // Copy SL to all visible assets
  const copySLToAll = (value: number, assets: string[]) => {
    const newSettings = { ...assetSettings };
    for (const symbol of assets) {
      newSettings[symbol] = {
        tp: newSettings[symbol]?.tp ?? 0.2,
        sl: value
      };
    }
    setAssetSettings(newSettings);
  };

  // Fetch all assets with liquidations for dropdown (with counts, sorted by activity)
  const { data: assetLiquidationCounts } = useQuery<Record<string, number>>({
    queryKey: ["liquidation-counts-by-asset"],
    queryFn: async () => {
      const res = await fetch("/api/liquidations/counts-by-asset");
      if (!res.ok) throw new Error("Failed to fetch liquidation counts");
      return res.json();
    },
    staleTime: 60 * 1000, // Cache for 1 minute
  });

  // Sort assets by liquidation count (highest first) and filter by search
  const sortedAssets = assetLiquidationCounts
    ? Object.entries(assetLiquidationCounts)
        .sort((a, b) => b[1] - a[1]) // Sort by count descending
        .filter(([symbol]) =>
          assetSearch === "" || symbol.toLowerCase().includes(assetSearch.toLowerCase())
        )
    : [];

  // Fetch enabled trading strategies to highlight them (same source as Settings page)
  // Filter by selected credential to show only active strategies for current account
  const { data: enabledTradingStrategies } = useQuery<Array<{ symbol: string; enabled: boolean }>>({
    queryKey: ["trading-strategies", selectedCredentialId],
    queryFn: async () => {
      const params = selectedCredentialId ? `?credentialId=${selectedCredentialId}` : '';
      const res = await fetch(`/api/trading/strategies${params}`);
      if (!res.ok) throw new Error("Failed to fetch trading strategies");
      return res.json();
    },
    staleTime: 60 * 1000, // Cache for 1 minute
    enabled: !!selectedCredentialId, // Only fetch when we have a credential selected
  });

  // Create a Set for quick lookup of enabled assets (from strategies with enabled=true)
  const enabledAssetsSet = new Set(
    (enabledTradingStrategies || [])
      .filter(s => s.enabled)
      .map(s => s.symbol)
  );

  const { data, isLoading, error } = useQuery({
    queryKey: ["liquidation-momentum-analysis", selectedAssets, minPercentile, maxPercentile, daysBack],
    queryFn: async () => {
      console.log('Fetching momentum analysis for:', selectedAssets.length === 0 ? 'ALL' : selectedAssets.join(','), 'percentile:', minPercentile, '-', maxPercentile, 'daysBack:', daysBack);
      const params = new URLSearchParams({ threshold: defaultThreshold.toString() });
      if (selectedAssets.length > 0) {
        params.append('symbols', selectedAssets.join(','));
      }
      params.append('minPercentile', minPercentile.toString());
      params.append('maxPercentile', maxPercentile.toString());
      if (daysBack > 0) {
        params.append('daysBack', daysBack.toString());
      }
      const res = await fetch(`/api/liquidations/momentum-analysis?${params}`);
      if (!res.ok) {
        const errorText = await res.text();
        console.error('API error:', errorText);
        throw new Error("Failed to fetch momentum analysis");
      }
      const result = await res.json();
      console.log('Momentum analysis result:', result);
      return result;
    },
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
    retry: 1,
    gcTime: 10 * 60 * 1000, // Keep in cache for 10 minutes
  });

  // Toggle asset selection
  const toggleAsset = (symbol: string) => {
    const newAssets = selectedAssets.includes(symbol)
      ? selectedAssets.filter((s: string) => s !== symbol)
      : [...selectedAssets, symbol];
    setSelectedAssets(newAssets);
  };

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.asset-dropdown')) {
        setDropdownOpen(false);
        setAssetSearch(""); // Clear search when closing
      }
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, []);

  return (
    <div className="space-y-4">
      {/* Controls - always visible */}
      <div className="flex items-center gap-4 flex-wrap">
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
            Assets:
          </label>
          <div className="relative asset-dropdown">
            <button
              onClick={() => setDropdownOpen(!dropdownOpen)}
              className="flex items-center justify-between w-56 px-3 py-2 text-sm border border-zinc-300 dark:border-zinc-700 rounded bg-white dark:bg-zinc-900 text-zinc-950 dark:text-zinc-50 hover:bg-zinc-50 dark:hover:bg-zinc-800"
            >
              <span className="truncate">
                {selectedAssets.length === 0
                  ? 'All Assets'
                  : selectedAssets.length === 1
                    ? selectedAssets[0]
                    : `${selectedAssets.length} selected`}
              </span>
              <svg className={`w-4 h-4 ml-2 transition-transform ${dropdownOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {dropdownOpen && (
              <div className="absolute top-full left-0 mt-1 w-72 bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded shadow-lg z-50">
                {/* Search input */}
                <div className="p-2 border-b border-zinc-200 dark:border-zinc-700">
                  <input
                    type="text"
                    placeholder="Search assets..."
                    value={assetSearch}
                    onChange={(e) => setAssetSearch(e.target.value)}
                    className="w-full px-2 py-1.5 text-sm border border-zinc-300 dark:border-zinc-700 rounded bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 placeholder-zinc-400"
                    onClick={(e) => e.stopPropagation()}
                    autoFocus
                  />
                </div>
                <div className="max-h-72 overflow-y-auto">
                  {/* All Assets option */}
                  {assetSearch === "" && (
                    <>
                      <div
                        onClick={() => setSelectedAssets([])}
                        className={`flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                          selectedAssets.length === 0 ? 'bg-lime-50 dark:bg-lime-900/20' : ''
                        }`}
                      >
                        <div className={`w-4 h-4 border rounded flex items-center justify-center ${
                          selectedAssets.length === 0
                            ? 'bg-lime-500 border-lime-500'
                            : 'border-zinc-400'
                        }`}>
                          {selectedAssets.length === 0 && (
                            <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </div>
                        <span className="text-sm font-medium">All Assets</span>
                        <span className="ml-auto text-xs text-zinc-500">
                          {assetLiquidationCounts ? Object.values(assetLiquidationCounts).reduce((a, b) => a + b, 0).toLocaleString() : 0}
                        </span>
                      </div>
                      <div className="border-t border-zinc-200 dark:border-zinc-700" />
                    </>
                  )}
                  {/* Individual assets - sorted by liquidation count, with search filter */}
                  {sortedAssets.map(([symbol, count]) => {
                    const isActiveStrategy = enabledAssetsSet.has(symbol);
                    return (
                      <div
                        key={symbol}
                        onClick={() => toggleAsset(symbol)}
                        className={`flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                          selectedAssets.includes(symbol) ? 'bg-lime-50 dark:bg-lime-900/20' : ''
                        }`}
                      >
                        <div className={`w-4 h-4 border rounded flex items-center justify-center flex-shrink-0 ${
                          selectedAssets.includes(symbol)
                            ? 'bg-lime-500 border-lime-500'
                            : 'border-zinc-400'
                        }`}>
                          {selectedAssets.includes(symbol) && (
                            <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </div>
                        <span className={`text-sm ${isActiveStrategy ? 'text-lime-400 font-medium' : ''}`}>
                          {symbol}
                        </span>
                        {isActiveStrategy && (
                          <span className="text-[10px] px-1 py-0.5 bg-lime-500/20 text-lime-400 rounded flex-shrink-0">
                            active
                          </span>
                        )}
                        <span className="ml-auto text-xs text-zinc-500 font-mono">
                          {count.toLocaleString()}
                        </span>
                      </div>
                    );
                  })}
                  {sortedAssets.length === 0 && assetSearch !== "" && (
                    <div className="px-3 py-4 text-sm text-zinc-500 text-center">
                      No assets match "{assetSearch}"
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
            Percentile:
          </label>
          <input
            type="number"
            min="0"
            max="100"
            step="1"
            value={minPercentile}
            onChange={(e) => setMinPercentile(Math.max(0, Math.min(100, parseFloat(e.target.value) || 0)))}
            className="w-16 px-2 py-1 text-sm border border-zinc-300 dark:border-zinc-700 rounded bg-white dark:bg-zinc-900 text-zinc-950 dark:text-zinc-50"
          />
          <span className="text-sm text-zinc-600 dark:text-zinc-400">to</span>
          <input
            type="number"
            min="0"
            max="100"
            step="1"
            value={maxPercentile}
            onChange={(e) => setMaxPercentile(Math.max(0, Math.min(100, parseFloat(e.target.value) || 100)))}
            className="w-16 px-2 py-1 text-sm border border-zinc-300 dark:border-zinc-700 rounded bg-white dark:bg-zinc-900 text-zinc-950 dark:text-zinc-50"
          />
          <span className="text-sm text-zinc-600 dark:text-zinc-400">%</span>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
            Time Range:
          </label>
          <select
            value={daysBack}
            onChange={(e) => setDaysBack(parseInt(e.target.value))}
            className="px-2 py-1 text-sm border border-zinc-300 dark:border-zinc-700 rounded bg-white dark:bg-zinc-900 text-zinc-950 dark:text-zinc-50"
          >
            <option value={0}>All Time</option>
            <option value={1}>Last 24 hours</option>
            <option value={3}>Last 3 days</option>
            <option value={7}>Last 7 days</option>
            <option value={14}>Last 14 days</option>
            <option value={30}>Last 30 days</option>
            <option value={60}>Last 60 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </div>
        {data && (
          <div className="text-xs text-zinc-600 dark:text-zinc-400">
            <p>
              <strong>Analyzing {data.totalAnalyzed} liquidations</strong> • Looking {data.lookAheadMinutes} minutes ahead
              {(minPercentile > 0 || maxPercentile < 100) && ` • ${minPercentile}%-${maxPercentile}% size range`}
              {daysBack > 0 && ` • Last ${daysBack === 1 ? '24 hours' : `${daysBack} days`}`}
            </p>
          </div>
        )}
      </div>

      {/* Cache Status & Background Analysis */}
      <CacheStatusBar isLight={isLight} selectedAssets={selectedAssets} />

      {/* Loading State with Progress */}
      {isLoading && (
        <LoadingProgress selectedAssets={selectedAssets} isLight={isLight} />
      )}

      {/* Error State */}
      {error && !isLoading && (
        <div className="text-center text-red-500">Error loading analysis: {(error as Error).message}</div>
      )}

      {/* No Data State */}
      {!isLoading && !error && (!data || !data.assets || data.assets.length === 0) && (
        <div className="text-center text-zinc-500">Not enough liquidation data for analysis</div>
      )}

      {/* Visual Results Grid */}
      {!isLoading && !error && data && data.assets && data.assets.length > 0 && (
        <>
          {/* Legend */}
          <div className="flex items-center justify-center gap-6 text-xs text-zinc-500 mb-4">
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded" style={{ backgroundColor: isLight ? 'rgb(120, 120, 120)' : 'rgb(245, 158, 11)' }}></div>
              <span>Continuation (momentum)</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded" style={{ backgroundColor: isLight ? 'rgb(0, 0, 0)' : 'rgb(6, 182, 212)' }}></div>
              <span>Reversal (mean revert)</span>
            </div>
          </div>

          {/* Asset Cards Grid with Individual TP/SL Controls */}
          {/* Show cards for all selected assets, not just those with data */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {(selectedAssets.length > 0 ? selectedAssets : data.assets.map((a: any) => a.symbol)).map((symbol: string) => (
              <AssetBehaviorCard
                key={symbol}
                symbol={symbol}
                isTraded={enabledAssetsSet.has(symbol)}
                minPercentile={minPercentile}
                daysBack={daysBack}
                tpValue={getAssetTP(symbol)}
                slValue={getAssetSL(symbol)}
                onUpdateTP={(value) => updateAssetTP(symbol, value)}
                onUpdateSL={(value) => updateAssetSL(symbol, value)}
                onCopyTPToAll={(value) => copyTPToAll(value, selectedAssets.length > 0 ? selectedAssets : data.assets.map((a: any) => a.symbol))}
                onCopySLToAll={(value) => copySLToAll(value, selectedAssets.length > 0 ? selectedAssets : data.assets.map((a: any) => a.symbol))}
                isLight={isLight}
              />
            ))}
          </div>

          {/* Summary insight */}
          <div className="mt-4 text-xs text-zinc-500 text-center">
            <span className={isLight ? 'font-semibold' : 'text-cyan-400'}>{isLight ? 'Dark' : 'Cyan'}-heavy</span> = price tends to reverse after liquidations •
            <span className={`ml-2 ${isLight ? 'text-zinc-400' : 'text-amber-400'}`}>{isLight ? 'Gray' : 'Amber'}-heavy</span> = price tends to continue
          </div>
        </>
      )}
    </div>
  );
}
