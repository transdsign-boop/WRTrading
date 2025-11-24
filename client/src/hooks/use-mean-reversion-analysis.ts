import { useState, useEffect } from "react";

export interface HourAnalysis {
  hour: number;
  meanReversion: number;
  trend: number;
  total: number;
  meanReversionRate: number;
}

export interface DayAnalysis {
  day: number;
  dayName: string;
  hours: HourAnalysis[];
}

export interface MeanReversionResponse {
  distribution: DayAnalysis[];
  totalMeanReversion: number;
  totalTrend: number;
  overallMeanReversionRate: number;
  count: number;
  symbol: string;
  symbols?: string[];
  interval: string;
}

export function useMeanReversionAnalysis(
  symbol: string = "BTCUSDT",
  interval: string = "1h"
) {
  const [data, setData] = useState<MeanReversionResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchAnalysis = async () => {
      try {
        setIsLoading(true);

        // Always use 3000 candles for better statistical significance
        const lookback = 3000;
        const url = `/api/analysis/mean-reversion?symbol=${symbol}&interval=${interval}&lookback=${lookback}`;
        const response = await fetch(url);

        if (!response.ok) {
          throw new Error(`Failed to fetch analysis: ${response.statusText}`);
        }

        const result = await response.json();
        setData(result);
        setError(null);
      } catch (err) {
        console.error("Error fetching mean reversion analysis:", err);
        setError(err instanceof Error ? err.message : "Unknown error");
      } finally {
        setIsLoading(false);
      }
    };

    fetchAnalysis();

    // Refresh every 10 minutes
    const interval_id = setInterval(fetchAnalysis, 10 * 60 * 1000);

    return () => clearInterval(interval_id);
  }, [symbol, interval]);

  return { data, isLoading, error };
}
