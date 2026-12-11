/**
 * Common selectors used across tests
 */

export const selectors = {
    // Authentication
    auth: {
        emailInput: 'input[type="email"]',
        passwordInput: 'input[type="password"]',
        loginButton: 'button[type="submit"]',
        signupButton: 'button:has-text("Sign Up")',
        logoutButton: 'button:has-text("Logout"), button:has-text("Sign Out")',
    },

    // Navigation
    nav: {
        dashboard: 'a[href="/dashboard"]',
        players: 'a[href="/dashboard/players"]',
        matches: 'a[href="/dashboard/matches"]',
        live: 'a[href="/dashboard/live"]',
        teamAdmin: 'a[href="/dashboard/team/admin"]',
    },

    // Players
    players: {
        addPlayerButton: 'button:has-text("Add Player"), a:has-text("Add Player")',
        playerCard: '[data-testid="player-card"], .player-card',
        playerName: 'input[name="name"], input[placeholder*="name" i]',
        playerGender: 'select[name="gender"]',
        saveButton: 'button:has-text("Save")',
        deleteButton: 'button:has-text("Delete")',
    },

    // Matches
    matches: {
        newMatchButton: 'button:has-text("New Match"), a:has-text("New Match")',
        matchCard: '[data-testid="match-card"], .match-card',
        matchType: 'select[name="match_type"], input[name="match_type"]',
        dateInput: 'input[type="date"]',
        startMatchButton: 'button:has-text("Start Match")',
        completeMatchButton: 'button:has-text("Complete")',
    },

    // Live Match
    live: {
        eventTapBar: '[data-testid="event-tap-bar"]',
        forehandWinner: 'button:has-text("FH Winner")',
        backhandWinner: 'button:has-text("BH Winner")',
        forehandError: 'button:has-text("FH Error")',
        backhandError: 'button:has-text("BH Error")',
        ace: 'button:has-text("Ace")',
        doubleFault: 'button:has-text("Double Fault")',
        saveStats: 'button:has-text("Save")',
        nextSet: 'button:has-text("Next Set")',
    },

    // Team
    team: {
        createTeamButton: 'button:has-text("Create Team")',
        joinTeamButton: 'button:has-text("Join Team")',
        teamNameInput: 'input[name="team_name"], input[placeholder*="team" i]',
        approveButton: 'button:has-text("Approve")',
        rejectButton: 'button:has-text("Reject")',
    },

    // Common
    common: {
        submitButton: 'button[type="submit"]',
        cancelButton: 'button:has-text("Cancel")',
        confirmButton: 'button:has-text("Confirm")',
        closeButton: 'button:has-text("Close")',
        loadingSpinner: '[data-testid="loading"], .loading',
    },
};

/**
 * Helper to get a flexible selector that tries multiple options
 */
export function flexibleSelector(...options: string[]): string {
    return options.join(', ');
}
