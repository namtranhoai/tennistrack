# Troubleshooting Guide

## Database Issues

### Player Creation Fails with 409 Conflict Error

**Symptoms:**
- Cannot create new players
- Browser console shows: `409 Conflict`
- Error message: `duplicate key value violates unique constraint "players_pkey"`

**Root Cause:**
The PostgreSQL sequence for the `player_id` column is out of sync with the actual data in the table.

**Solution:**

1. **Run the fix script against the database** (on the server, from the app folder):
   ```bash
   docker run --rm -i --network database-network postgres:17-bookworm \
     psql 'postgresql://tennistrack:PASSWORD@postgresql:5432/tennistrack' < fix-player-sequence.sql
   ```
   Use the `DATABASE_URL` from `.env` (see [DEPLOY.md](DEPLOY.md)).

2. **Check the output:**
   - The query should return a number (e.g., 10, 15, etc.)
   - This number is the new starting value for the sequence
   - Try creating a new player in the application
   - The player should be created successfully

**Alternative Method (Manual):**

If you prefer to run the command directly, execute this with `psql`:

```sql
SELECT setval(
    pg_get_serial_sequence('players', 'player_id'),
    COALESCE((SELECT MAX(player_id) FROM players), 0) + 1,
    false
);
```

### Similar Issues with Other Tables

If you encounter similar "duplicate key" errors with other tables (e.g., `matches`, `teams`), you can use the same approach:

**For matches table:**
```sql
SELECT setval(
    pg_get_serial_sequence('matches', 'match_id'),
    COALESCE((SELECT MAX(match_id) FROM matches), 0) + 1,
    false
);
```

**For sets table:**
```sql
SELECT setval(
    pg_get_serial_sequence('sets', 'set_id'),
    COALESCE((SELECT MAX(set_id) FROM sets), 0) + 1,
    false
);
```

**General Template:**
```sql
SELECT setval(
    pg_get_serial_sequence('TABLE_NAME', 'ID_COLUMN'),
    COALESCE((SELECT MAX(ID_COLUMN) FROM TABLE_NAME), 0) + 1,
    false
);
```

Replace `TABLE_NAME` and `ID_COLUMN` with the appropriate values.

## Common Application Issues

### "No team membership found" Error

**Symptoms:**
- Cannot access players, matches, or other team data
- Error message: "No team membership found"

**Solution:**
1. Ensure you are logged in
2. Check that you have joined a team
3. Verify your team membership status is "approved" (not "pending" or "rejected")
4. Contact your team admin if your membership is pending

### Avatar Upload Fails

**Symptoms:**
- Cannot upload player avatars
- Upload button doesn't respond or shows an error

**Solution:**
1. Check file size (should be < 5MB)
2. Ensure file format is supported (JPG, PNG, GIF, WebP)
3. Check that the API's upload folder (`UPLOAD_DIR`, the `uploads` volume in `docker-compose.yml`) is writable
4. Check browser console for specific error messages

### Live Match Tracking Not Saving

**Symptoms:**
- Stats entered during live tracking are not saved
- Data disappears after switching players or sets

**Solution:**
1. Ensure the match status is "in_progress"
2. Verify you have a stable internet connection
3. Check that the player is marked as "tracked" (`is_tracked = true`)
4. Look for error messages in the browser console

## Getting Help

If you continue to experience issues:

1. Check the browser console (F12) for error messages
2. Check the Network tab for failed API requests
3. Check the API logs: `docker logs tennistrack-api --tail 50`
4. Review the environment variables in `.env` file
5. Contact the development team with:
   - Description of the issue
   - Steps to reproduce
   - Screenshots or error messages
   - Browser and OS information
