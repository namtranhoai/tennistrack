-- Fix for Player Creation Issue
-- Problem: Database sequence for player_id is out of sync with existing data
-- Solution: Reset the sequence to the next available ID after the current maximum

-- Reset the sequence for the players table
SELECT setval(
    pg_get_serial_sequence('players', 'player_id'),
    COALESCE((SELECT MAX(player_id) FROM players), 0) + 1,
    false
);

-- Expected output: A number representing the new sequence value
-- If successful, you should see a number (e.g., 10, 15, etc.)
