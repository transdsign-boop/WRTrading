import { useState, useEffect } from "react";

export interface SideSplit {
  long: number;
  short: number;
}

export interface TimeDistributionData {
  hour: number;
  '0-10': SideSplit;
  '10-20': SideSplit;
  '20-30': SideSplit;
  '30-40': SideSplit;
  '40-50': SideSplit;
  '50-60': SideSplit;
  '60-70': SideSplit;
  '70-80': SideSplit;
  '80-90': SideSplit;
  '90-100': SideSplit;
}

export interface PercentileThresholds {
  p10: number;
  p20: number;
  p30: number;
  p40: number;
  p50: number;
  p60: number;
  p70: number;
  p80: number;
  p90: number;
  p100: number;
}

export interface TimeDistributionResponse {
  distribution: TimeDistributionData[];
  percentileThresholds: PercentileThresholds;
  count: number;
  assets: string[];
}

export function useLiquidationTimeDistribution(selectedAssets: string[] = []) {
  const [data, setData] = useState<TimeDistributionResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchTimeDistribution = async () => {
      try {
        setIsLoading(true);

        // Build URL with asset filter if assets are selected
        const url = selectedAssets.length > 0
          ? `/api/liquidations/time-distribution?assets=${selectedAssets.join(',')}`
          : '/api/liquidations/time-distribution';

        const response = await fetch(url);

        if (!response.ok) {
          throw new Error(`Failed to fetch time distribution: ${response.statusText}`);
        }

        const result = await response.json();
        setData(result);
        setError(null);
      } catch (err) {
        console.error("Error fetching time distribution:", err);
        setError(err instanceof Error ? err.message : "Unknown error");
      } finally {
        setIsLoading(false);
      }
    };

    fetchTimeDistribution();

    // Refresh every 5 minutes to get updated data
    const interval = setInterval(fetchTimeDistribution, 5 * 60 * 1000);

    return () => clearInterval(interval);
  }, [selectedAssets.join(',')]); // Re-fetch when selected assets change

  return { data, isLoading, error };
}
