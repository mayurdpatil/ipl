import { Component, computed, signal, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

interface User { id: number; first_name: string; last_name: string; email: string; role: string; active: number; must_change_password: number; }
interface Team { id: number; name: string; abbreviation: string; logo: string; color: string; active: number; competition: string; }
interface Match {
 id: number; home_team_id: number; away_team_id: number; home_name: string; away_name: string;
 home_abbr: string; away_abbr: string; home_logo: string; away_logo: string; home_color: string; away_color: string;
 venue: string; starts_at: number; points: number; status: string; winner_team_id: number | null;
 my_team_id: number | null; my_attempts: number | null;
}
interface Standing { id: number; first_name: string; last_name: string; points: number; wins: number; picks: number; rank: number; }
interface History extends Match { team_id: number; earned: number; attempts: number; }
type Page = 'dashboard' | 'matches' | 'leaderboard' | 'history' | 'admin';
type Dialog = 'match' | 'result' | 'user' | 'team' | 'selections' | 'credentials' | 'password' | null;
class ApiFailure extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

@Component({ selector: 'mipl-app', standalone: true, imports: [CommonModule, FormsModule], templateUrl: './app.html' })
export class App implements OnDestroy {
 readonly user = signal<User | null>(null);
 readonly initializing = signal(true);
 readonly loading = signal(false);
 readonly busy = signal(false);
 readonly error = signal('');
 readonly notice = signal('');
 readonly localPreview = signal(false);
 readonly page = signal<Page>('dashboard');
 readonly matches = signal<Match[]>([]);
 readonly teams = signal<Team[]>([]);
 readonly allTeams = signal<Team[]>([]);
 readonly standings = signal<Standing[]>([]);
 readonly users = signal<User[]>([]);
 readonly venues = signal<{ id: number; name: string }[]>([]);
 readonly history = signal<History[]>([]);
 readonly now = signal(Date.now());
 readonly matchFilter = signal('upcoming');
 readonly adminTab = signal('fixtures');
 readonly dialog = signal<Dialog>(null);
 readonly selectedMatch = signal<Match | null>(null);
 readonly selections = signal<any[]>([]);
 readonly pendingPicks = signal<Record<number, number>>({});
 readonly credential = signal<{ email: string; password: string } | null>(null);
 readonly isAdmin = computed(() => this.user()?.role === 'admin');
 readonly me = computed(() => this.standings().find(row => row.id === this.user()?.id));
 readonly upcoming = computed(() => this.matches().filter(m => m.status === 'scheduled' && m.starts_at > this.now()));
 readonly nextMatch = computed(() => this.upcoming()[0] ?? null);
 readonly featuredMatches = computed(() => this.upcoming().slice(1, 3));
 readonly completed = computed(() => this.matches().filter(m => m.status !== 'scheduled').length);
 readonly myPicks = computed(() => this.matches().filter(m => !!m.my_team_id).length);
 readonly filteredMatches = computed(() => this.matches().filter(m => {
  const filter = this.matchFilter();
  if (filter === 'upcoming') return m.status === 'scheduled' && m.starts_at > this.now();
  if (filter === 'locked') return m.status === 'scheduled' && m.starts_at <= this.now();
  if (filter === 'completed') return m.status !== 'scheduled';
  return true;
 }));
 loginForm = { email: '', password: '' };
 passwordForm = { currentPassword: '', newPassword: '', confirm: '' };
 matchForm = this.emptyMatch();
 resultForm = { status: 'completed', winner_team_id: 0 };
 userForm = { id: 0, first_name: '', last_name: '', email: '', active: true };
 teamForm = { id: 0, name: '', abbreviation: '', color: '#93e77f', active: true };
 private readonly clock = setInterval(() => this.now.set(Date.now() + this.serverOffset), 1000);
 private serverOffset = 0;
 private toastTimer?: ReturnType<typeof setTimeout>;

 constructor() { void this.restore(); }
 ngOnDestroy(): void { clearInterval(this.clock); if (this.toastTimer) clearTimeout(this.toastTimer); }
 private emptyMatch() { return { id: 0, home_team_id: 0, away_team_id: 0, venue: '', localStart: '', points: 1 }; }
 private async api<T = any>(path: string, method = 'GET', payload?: unknown): Promise<T> {
  const response = await fetch('/api' + path, { method, credentials: 'same-origin', headers: payload === undefined ? {} : { 'content-type': 'application/json' }, body: payload === undefined ? undefined : JSON.stringify(payload) });
  const result = await response.json();
  if (!response.ok) {
   if (response.status === 401 && path !== '/auth/login') { this.user.set(null); this.clearPrivateData(); }
   if (result.error === 'PASSWORD_CHANGE_REQUIRED') this.dialog.set('password');
   throw new ApiFailure(response.status, result.error || 'Request failed. Please try again.');
  }
  return result as T;
 }
 private async restore(): Promise<void> {
  try {
   const result = await this.api('/auth/me'); this.setIdentity(result);
   if (result.user.must_change_password) this.dialog.set('password'); else await this.refresh();
  } catch (error) { if (!(error instanceof ApiFailure && error.status === 401)) this.showError(error); }
  finally { this.initializing.set(false); }
 }
 private setIdentity(result: any): void {
  this.user.set(result.user); if (result.localPreview !== undefined) this.localPreview.set(result.localPreview);
  if (result.serverTime) this.serverOffset = result.serverTime - Date.now();
 }
 async login(): Promise<void> {
  await this.perform(async () => {
   const result = await this.api('/auth/login', 'POST', this.loginForm); this.setIdentity(result);
   this.loginForm.password = ''; this.page.set('dashboard');
   if (result.user.must_change_password) this.dialog.set('password'); else await this.refresh();
  });
 }
 async logout(): Promise<void> {
  await this.perform(async () => { await this.api('/auth/logout', 'POST', {}); this.user.set(null); this.dialog.set(null); this.clearPrivateData(); });
 }
 private clearPrivateData(): void {
  this.matches.set([]); this.standings.set([]); this.users.set([]); this.history.set([]); this.selections.set([]); this.pendingPicks.set({}); this.credential.set(null); this.allTeams.set([]);
 }
 async changePassword(): Promise<void> {
  if (this.passwordForm.newPassword !== this.passwordForm.confirm) { this.error.set('The new passwords do not match.'); return; }
  await this.perform(async () => {
   const result = await this.api('/auth/password', 'POST', this.passwordForm); this.user.set(result.user);
   this.passwordForm = { currentPassword: '', newPassword: '', confirm: '' }; this.dialog.set(null); await this.refresh(); this.toast('Your new password is saved. You’re ready to play.');
  });
 }
 async refresh(): Promise<void> {
  this.loading.set(true);
  try {
   const [matches, teams, board, venues] = await Promise.all([this.api('/matches'), this.api('/teams'), this.api('/leaderboard'), this.api('/venues')]);
   this.matches.set(matches.items); this.teams.set(teams.items); this.standings.set(board.items); this.venues.set(venues.items);
   this.serverOffset = matches.serverTime - Date.now(); this.now.set(matches.serverTime);
   if (this.isAdmin()) {
    const [users, allTeams] = await Promise.all([this.api('/admin/users'), this.api('/teams?all=1')]); this.users.set(users.items); this.allTeams.set(allTeams.items);
   }
   if (this.page() === 'history') this.history.set((await this.api('/me/history')).items);
  } finally { this.loading.set(false); }
 }
 async go(page: Page): Promise<void> {
  this.page.set(page); this.error.set('');
  if (page === 'history') await this.perform(async () => { this.history.set((await this.api('/me/history')).items); });
 }
 choose(match: Match, team: number): void { if (this.canPick(match)) this.pendingPicks.update(picks => ({ ...picks, [match.id]: team })); }
 chosen(match: Match): number | null { return this.pendingPicks()[match.id] ?? match.my_team_id; }
 canPick(match: Match): boolean { return match.status === 'scheduled' && match.starts_at > this.now() && (match.my_attempts ?? 0) < 3; }
 remaining(match: Match): number { return Math.max(0, 3 - (match.my_attempts ?? 0)); }
 canReveal(match: Match): boolean { return this.isAdmin() || match.starts_at <= this.now(); }
 async submitPick(match: Match): Promise<void> {
  const team = this.chosen(match); if (!team) { this.error.set('Choose your team first.'); return; }
  if (!confirm(`Back ${team === match.home_team_id ? match.home_name : match.away_name}? This uses one of your three submissions.`)) return;
  await this.perform(async () => {
   await this.api(`/matches/${match.id}/pick`, 'POST', { team_id: team });
   this.pendingPicks.update(picks => { const copy = { ...picks }; delete copy[match.id]; return copy; });
   await this.refresh(); this.toast('Pick locked in. Good luck!');
  });
 }
 async reveal(match: Match): Promise<void> {
  await this.perform(async () => { const result = await this.api(`/matches/${match.id}/selections`); this.selectedMatch.set(match); this.selections.set(result.items); this.dialog.set('selections'); });
 }
 openMatch(match?: Match): void {
  this.error.set(''); this.matchForm = match ? { id: match.id, home_team_id: match.home_team_id, away_team_id: match.away_team_id, venue: match.venue, localStart: this.indiaInput(match.starts_at), points: match.points } : this.emptyMatch(); this.dialog.set('match');
 }
 async saveMatch(): Promise<void> {
  await this.perform(async () => {
   const { id, localStart, ...fields } = this.matchForm;
   if (!localStart) throw new Error('Choose a start date and time.');
   const starts_at = Date.parse(localStart + ':00+05:30'); if (!Number.isFinite(starts_at)) throw new Error('Choose a valid start time.');
   await this.api('/admin/matches' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', { ...fields, starts_at }); this.dialog.set(null); await this.refresh(); this.toast(id ? 'Fixture updated.' : 'New fixture added.');
  });
 }
 openResult(match: Match): void { this.selectedMatch.set(match); this.resultForm = { status: match.status === 'scheduled' ? 'completed' : match.status, winner_team_id: match.winner_team_id ?? match.home_team_id }; this.error.set(''); this.dialog.set('result'); }
 async saveResult(): Promise<void> {
  const match = this.selectedMatch(); if (!match) return;
  if (!confirm('Save this result? The leaderboard will be recalculated automatically.')) return;
  await this.perform(async () => { await this.api(`/admin/matches/${match.id}/result`, 'POST', this.resultForm); this.dialog.set(null); await this.refresh(); this.toast('Result saved. Leaderboard updated.'); });
 }
 async deleteMatch(match: Match): Promise<void> {
  if (!confirm('Delete this fixture? Fixtures with player picks must be cancelled instead.')) return;
  await this.perform(async () => { await this.api(`/admin/matches/${match.id}`, 'DELETE'); await this.refresh(); this.toast('Fixture deleted.'); });
 }
 openUser(user?: User): void { this.userForm = user ? { id: user.id, first_name: user.first_name, last_name: user.last_name, email: user.email, active: !!user.active } : { id: 0, first_name: '', last_name: '', email: '', active: true }; this.error.set(''); this.dialog.set('user'); }
 async saveUser(): Promise<void> {
  await this.perform(async () => {
   const { id, ...fields } = this.userForm; const result = await this.api('/admin/users' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', fields);
   await this.refresh();
   if (result.temporaryPassword) { this.credential.set({ email: fields.email, password: result.temporaryPassword }); this.dialog.set('credentials'); }
   else { this.dialog.set(null); this.toast('Player updated.'); }
  });
 }
 async resetPassword(user: User): Promise<void> {
  if (!confirm(`Reset the password for ${user.first_name}? Existing sessions will end.`)) return;
  await this.perform(async () => { const result = await this.api(`/admin/users/${user.id}/reset-password`, 'POST', {}); this.credential.set({ email: user.email, password: result.temporaryPassword }); this.dialog.set('credentials'); await this.refresh(); });
 }
 async deactivate(user: User): Promise<void> {
  if (!confirm(`Deactivate ${user.first_name}? Their account and game history will be retained.`)) return;
  await this.perform(async () => { await this.api(`/admin/users/${user.id}`, 'DELETE'); await this.refresh(); this.toast('Player deactivated.'); });
 }
 openTeam(team?: Team): void { this.teamForm = team ? { id: team.id, name: team.name, abbreviation: team.abbreviation, color: team.color, active: !!team.active } : { id: 0, name: '', abbreviation: '', color: '#93e77f', active: true }; this.error.set(''); this.dialog.set('team'); }
 async saveTeam(): Promise<void> {
  await this.perform(async () => { const { id, ...fields } = this.teamForm; await this.api('/admin/teams' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', fields); this.dialog.set(null); await this.refresh(); this.toast('Team saved.'); });
 }
 async deactivateTeam(team: Team): Promise<void> {
  if (!confirm(`Deactivate ${team.name}? Previous fixtures and picks will be retained.`)) return;
  await this.perform(async () => { await this.api(`/admin/teams/${team.id}`, 'DELETE'); await this.refresh(); this.toast('Team deactivated.'); });
 }
 close(): void { if (this.user()?.must_change_password || this.busy()) return; this.dialog.set(null); this.error.set(''); this.credential.set(null); }
 openPassword(): void { this.passwordForm = { currentPassword: '', newPassword: '', confirm: '' }; this.error.set(''); this.dialog.set('password'); }
 teamStyle(abbr: string): Record<string, string> {
  const palettes: Record<string, [string,string,string]> = {
   CSK: ['#ffd500','#092969','#f69c16'], MI: ['#0878c9','#ffffff','#33b1e8'],
   RCB: ['#e6082a','#ffffff','#062662'], KKR: ['#6026a0','#fff2b6','#e1af29'],
   RR: ['#ed087b','#ffffff','#223c91'], GT: ['#073344','#ffffff','#c5ad68'],
   DD: ['#2359b9','#ffffff','#ec2948'], KXP: ['#e60829','#ffffff','#f7b34a'],
   SH: ['#ed6b0a','#ffffff','#482c66'], LSG: ['#128cb2','#ffffff','#fa833d'],
  };
  const [background,ink,accent] = palettes[abbr] ?? ['#23418a','#ffffff','#4ea2df'];
  return { '--team-bg': background, '--team-ink': ink, '--team-accent': accent };
 }
 status(match: Match): string { return match.status === 'scheduled' ? (match.starts_at > this.now() ? 'Upcoming' : 'Locked') : match.status === 'completed' ? 'Final result' : match.status === 'draw' ? 'Draw' : 'Cancelled'; }
 countdown(starts: number): string { const minutes = Math.max(0, Math.floor((starts - this.now()) / 60000)); if (!minutes) return starts > this.now() ? 'Less than a minute' : 'Selections locked'; const days = Math.floor(minutes / 1440); const hours = Math.floor(minutes % 1440 / 60); return days ? `${days}d ${hours}h` : `${hours}h ${minutes % 60}m`; }
 date(value: number, full = false): string { return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', ...(full ? { year: 'numeric' } : {}), hour: 'numeric', minute: '2-digit' }).format(value); }
 indiaInput(value: number): string { return new Date(value + 330 * 60000).toISOString().slice(0, 16); }
 initials(first: string, last = ''): string { return ((first[0] ?? '') + (last[0] ?? '')).toUpperCase(); }
 winner(match: Match): string { return match.winner_team_id === match.home_team_id ? match.home_name : match.away_name; }
 greeting(): string { return Number(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hourCycle: 'h23' }).format(this.now())) < 12 ? 'Good morning' : 'Welcome back'; }
 async reload(): Promise<void> { await this.perform(() => this.refresh()); }
 private showError(error: unknown): void { this.error.set(error instanceof Error ? error.message : 'Something went wrong. Please try again.'); }
 private async perform(action: () => Promise<void>): Promise<void> {
  if (this.busy()) return; this.busy.set(true); this.error.set('');
  try { await action(); } catch (error) { this.showError(error); } finally { this.busy.set(false); }
 }
 private toast(message: string): void { this.notice.set(message); if (this.toastTimer) clearTimeout(this.toastTimer); this.toastTimer = setTimeout(() => this.notice.set(''), 4500); }
}
