-- Add initial_balance column to trading_config table
ALTER TABLE trading_config
ADD COLUMN IF NOT EXISTS initial_balance DECIMAL(20, 2);
