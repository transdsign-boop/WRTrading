import { useState, useEffect } from "react";

export interface DayHourCell {
  hour: number;
  long: number;
  short: number;
  total: number;
}

export interface DayDistribution {
  day: number;
  dayName: string;
  hours: DayHourCell[];
}

export interface DayHourDistributionResponse {
  distribution: DayDistribution[];
  maxTotal: number;
  count: number;
  assets: string[];
}

export function useLiquidationDayHourDistribution(selectedAssets: string[] = []) {
  const [data, setData] = useState<DayHourDistributionResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchDayHourDistribution = async () => {
      try {
        setIsLoading(true);

        const url = selectedAssets.length > 0
          ? `/api/liquidations/day-hour-distribution?assets=${selectedAssets.join(',')}`
          : '/api/liquidations/day-hour-distribution';

        const response = await fetch(url);

        if (!response.ok) {
          throw new Error(`Failed to fetch day-hour distribution: ${response.statusText}`);
        }

        const result = await response.json();
        setData(result);
        setError(null);
      } catch (err) {
        console.error("Error fetching day-hour distribution:", err);
        setError(err instanceof Error ? err.message : "Unknown error");
      } finally {
        setIsLoading(false);
      }
    };

    fetchDayHourDistribution();

    // Refresh every 5 minutes
    const interval = setInterval(fetchDayHourDistribution, 5 * 60 * 1000);

    return () => clearInterval(interval);
  }, [selectedAssets.join(',')]);

  return { data, isLoading, error };
}
