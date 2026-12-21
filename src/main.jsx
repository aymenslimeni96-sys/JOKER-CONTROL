import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./overrides.css";

const API = "/api";
const isArabic = (value = "") => /[\u0600-\u06ff]/.test(value);
const NAV_SECTIONS = [
  { id: "overview-section", title: "Overview", icon: "◈", items: [
    ["overview", "Dashboard home"], ["stats", "Server statistics"], ["bot-status", "Bot status"], ["recent-activity", "Recent activity"]
  ] },
  { id: "security-section", title: "Security", icon: "⬡", items: [
    ["security", "Protection center"], ...[
      ["anti_nuke", "Anti-Nuke"], ["anti_raid", "Anti-Raid"], ["anti_spam", "Anti-Spam"], ["anti_bot", "Anti-Bot"],
      ["anti_scam", "Anti-Scam"], ["anti_phishing", "Anti-Phishing"], ["anti_webhook", "Anti-Webhook"], ["anti_alt", "Anti-Alt"],
      ["anti_mass_ban", "Anti-Mass-Ban"], ["anti_mass_kick", "Anti-Mass-Kick"], ["channel_guard", "Channel Guard"],
      ["role_guard", "Role Guard"], ["permission_guard", "Permission Guard"], ["anti_invite", "Anti-Invite"],
      ["anti_mention", "Anti-Mention"], ["backup_recovery", "Backup & Recovery"]
    ].map(([id, label]) => [`security:${id}`, label])
  ] },
  { id: "management-section", title: "Server Management", icon: "▤", items: [
    ["channels", "Channel management"], ["roles", "Role management"], ["members", "Member management"], ["permissions", "Permission management"]
  ] },
  { id: "community-section", title: "Community", icon: "♧", items: [
    ["welcome", "Welcome system"], ["auto-roles", "Auto roles"], ["verification", "Verification"],
    ["tickets", "Ticket system"], ["suggestions", "Suggestions"], ["announcements", "Announcements"]
  ] },
  { id: "automation-section", title: "Automation", icon: "⟳", items: [
    ["automation-moderation", "Automatic moderation"], ["custom-commands", "Custom commands"],
    ["scheduled-messages", "Scheduled messages"], ["auto-role-assignment", "Automatic role assignment"]
  ] },
  { id: "files-section", title: "File Center", icon: "⌑", items: [
    ["files", "APK uploads"], ["file-management", "File management"], ["download-links", "Download links"], ["download-statistics", "Download statistics"]
  ] },
  { id: "assistant-section", title: "AI Assistant", icon: "✳", items: [["assistant", "INFINOX AI command center"]] },
  { id: "settings-section", title: "Logs and Settings", icon: "≋", items: [
    ["security-logs", "Security logs"], ["audit-logs", "Audit logs"], ["notifications", "Notifications"],
    ["dashboard-settings", "Dashboard settings"], ["account-settings", "Account settings"]
  ] }
];

function App() {
  const [user, setUser] = useState(null);
  const [language, setLanguage] = useState(localStorage.getItem("joker-language") === "ar" ? "ar" : "en");
  const [csrf, setCsrf] = useState("");
  const [guilds, setGuilds] = useState([]);
  const [guildId, setGuildId] = useState("");
  const [overview, setOverview] = useState(null);
  const [overviewGuildId, setOverviewGuildId] = useState("");
  const [resourcesGuildId, setResourcesGuildId] = useState("");
  const [membersGuildId, setMembersGuildId] = useState("");
  const [activityGuildId, setActivityGuildId] = useState("");
  const [tab, setTab] = useState("overview");
  const [expandedSections, setExpandedSections] = useState({ "overview-section": true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [members, setMembers] = useState([]);
  const [resources, setResources] = useState({ channels: [], roles: [] });
  const [activityData, setActivityData] = useState({ events: [], actions: [], hasMoreEvents: false, hasMoreActions: false });
  const [messages, setMessages] = useState([
    { role: "assistant", content: "INFINOX AI is ready. Describe a server action in Arabic or English; sensitive changes are reviewed before they run." }
  ]);
  const [clarificationContext, setClarificationContext] = useState("");
  const [prompt, setPrompt] = useState("");
  const [pending, setPending] = useState(null);
  const [preview, setPreview] = useState(null);
  const [operationProgress, setOperationProgress] = useState(null);
  const [featureSettings, setFeatureSettings] = useState({});
  const [fileData, setFileData] = useState({});
  const [composer, setComposer] = useState({ type: "dm", memberId: "", channelId: "", message: "", embedTitle: "", embedDescription: "", embedColor: "#c8a75e" });
  const [structure, setStructure] = useState({
    channelType: "text", channelName: "", selectedChannelId: "", renamedChannel: "",
    channelParentId: "", roleName: "", roleColor: "#c8a75e", rolePermissions: [],
    selectedRoleId: "", editedRoleName: "", editedRoleColor: "#c8a75e", editedRolePermissions: [],
    selectedMemberId: "", selectedMemberIds: [], bulkScope: "selected",
    allow: [], deny: [], permissionTargetId: ""
  });

  const selectedGuild = useMemo(() => guilds.find((guild) => guild.id === guildId), [guilds, guildId]);
  const currentOverview = overviewGuildId === guildId ? overview : null;
  const currentResources = resourcesGuildId === guildId ? resources : { channels: [], roles: [] };
  const currentMembers = membersGuildId === guildId ? members : [];
  const currentActivity = activityGuildId === guildId ? activityData : { events: [], actions: [], hasMoreEvents: false, hasMoreActions: false };
  const currentFeatureSettings = featureSettings[guildId] ?? {};
  const currentFiles = fileData[guildId] ?? { files: [], stats: { count: 0, bytes: 0, downloads: 0 } };

  async function request(path, options = {}) {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.method && options.method !== "GET" ? { "X-CSRF-Token": csrf } : {}),
        ...options.headers
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
    return data;
  }

  async function pollOperation(operationGuildId, operationId) {
    try {
      let progress;
      do {
        await new Promise((resolve) => setTimeout(resolve, 750));
        progress = await request(`/guild/${operationGuildId}/operations/${operationId}`);
        setOperationProgress({ ...progress, guildId: operationGuildId });
      } while (progress.status === "running");
      if (progress.status !== "completed") setError(`Role operation finished with ${progress.failed} failed member updates.`);
      if (guildId === operationGuildId) {
        setMessages((items) => [...items, {
          role: "assistant",
          content: `Role operation ${progress.status}: ${progress.succeeded}/${progress.total} succeeded; ${progress.failed} failed; ${progress.protectedCount} protected or unchanged.`
        }]);
        await loadOverview();
      }
    } catch (err) {
      setError(`Could not retrieve operation progress: ${err.message}`);
    }
  }

  async function saveGuildSetting(setting, value) {
    try {
      await prepareAction({ type: "guild_setting", setting, value });
    } catch (err) {
      setError(err.message);
    }
  }

  async function submitSuggestion(event, message) {
    event.preventDefault();
    const config = currentFeatureSettings.suggestions;
    if (!config?.channelId) return setError("Configure a suggestions channel first.");
    try {
      await prepareAction({ type: "suggestion_submit", channelId: config.channelId, message });
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadGuildSetting(setting) {
    if (!guildId) return;
    const targetGuildId = guildId;
    try {
      const { value } = await request(`/guild/${targetGuildId}/settings/${setting}`);
      setFeatureSettings((current) => ({
        ...current, [targetGuildId]: { ...(current[targetGuildId] ?? {}), [setting]: value }
      }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadCustomCommands() {
    const targetGuildId = guildId;
    try { return await request(`/guild/${targetGuildId}/custom-commands`); }
    catch (err) { setError(err.message); return []; }
  }

  async function loadScheduledMessages() {
    const targetGuildId = guildId;
    try { return await request(`/guild/${targetGuildId}/scheduled`); }
    catch (err) { setError(err.message); return []; }
  }

  async function loadFiles() {
    const targetGuildId = guildId;
    try { return await request(`/guild/${targetGuildId}/files`); }
    catch (err) { setError(err.message); return { files: [], stats: { count: 0, bytes: 0, downloads: 0 } }; }
  }

  async function refreshFiles() {
    const targetGuildId = guildId;
    const result = await loadFiles();
    if (guildId === targetGuildId) setFileData((current) => ({ ...current, [targetGuildId]: result }));
    return result;
  }

  async function postPanel(type) {
    try {
      await prepareAction({ type });
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadSession() {
    try {
      const session = await request("/auth/me");
      setUser(session.user);
      setCsrf(session.csrfToken);
      const available = await request("/guilds");
      setGuilds(available);
      const preferred = available.find((guild) => guild.botPresent);
      if (preferred) setGuildId((current) => current || preferred.id);
    } catch (err) {
      if (location.search.includes("auth=failed")) setError("Discord sign-in did not complete. Please try again.");
      else if (err.message !== "Please sign in with Discord.") setError(err.message);
    }
  }

  useEffect(() => { loadSession(); }, []);

  async function loadOverview() {
    if (!guildId) return;
    const targetGuildId = guildId;
    try {
      const [data, guildResources] = await Promise.all([
        request(`/guild/${targetGuildId}/overview`), request(`/guild/${targetGuildId}/resources`)
      ]);
      if (guildId !== targetGuildId) return;
      setOverview(data);
      setOverviewGuildId(targetGuildId);
      setResources(guildResources);
      setResourcesGuildId(targetGuildId);
    } catch (err) {
      setError(err.message);
    }
  }

  async function prepareAction(action, targetGuildId = guildId) {
    const reviewed = await request("/actions/preview", {
      method: "POST", body: JSON.stringify({ guildId: targetGuildId, action })
    });
    if (guildId !== targetGuildId) return;
    setPending({ action, confirmationId: reviewed.confirmationId });
    setPreview(reviewed);
  }

  useEffect(() => {
    loadOverview();
    const timer = setInterval(loadOverview, 12_000);
    return () => clearInterval(timer);
  }, [guildId]);

  async function loadActivity(append = false) {
    if (!guildId) return;
    const targetGuildId = guildId;
    const params = new URLSearchParams({ limit: "50" });
    if (append) {
      params.set("eventBefore", String(activityData.events.at(-1)?.id ?? Number.MAX_SAFE_INTEGER));
      params.set("actionBefore", String(activityData.actions.at(-1)?.id ?? Number.MAX_SAFE_INTEGER));
    }
    try {
      const page = await request(`/guild/${targetGuildId}/activity?${params}`);
      if (guildId !== targetGuildId) return;
      setActivityData((current) => ({
        events: append ? [...current.events, ...page.events] : page.events,
        actions: append ? [...current.actions, ...page.actions] : page.actions,
        hasMoreEvents: page.hasMoreEvents,
        hasMoreActions: page.hasMoreActions
      }));
      setActivityGuildId(targetGuildId);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    if (["activity", "recent-activity", "security-logs", "audit-logs"].includes(tab)) loadActivity(false);
  }, [tab, guildId]);

  useEffect(() => {
    const settingByTab = {
      welcome: "welcome", "auto-roles": "welcome", "auto-role-assignment": "welcome",
      verification: "verification", tickets: "tickets", suggestions: "suggestions", notifications: "notifications"
    };
    const setting = settingByTab[tab];
    if (setting) loadGuildSetting(setting);
    if (tab === "announcements") refreshFiles();
  }, [tab, guildId]);

  async function handleLogin() {
    location.href = `${API}/auth/login`;
  }

  async function handleLogout() {
    await request("/auth/logout", { method: "POST" });
    location.reload();
  }

  async function sendPrompt(event) {
    event.preventDefault();
    if (!prompt.trim() || !guildId || busy) return;
    const targetGuildId = guildId;
    const entered = prompt.trim();
    const input = clarificationContext ? `${clarificationContext}\nUser clarification: ${entered}` : entered;
    setPrompt("");
    setClarificationContext("");
    setError("");
    setMessages((items) => [...items, { role: "user", content: input }]);
    setBusy(true);
    try {
      const intent = await request("/assistant/interpret", {
        method: "POST", body: JSON.stringify({
          guildId: targetGuildId, text: input,
          history: messages.slice(-8).map(({ role, content }) => ({ role, content }))
        })
      });
      if (guildId !== targetGuildId) return;
      if (intent.status !== "ready") {
        if (intent.status === "clarify") setClarificationContext(input);
        setMessages((items) => [...items, { role: "assistant", content: intent.question }]);
        return;
      }
      const reviewed = await request("/actions/preview", {
        method: "POST", body: JSON.stringify({ guildId: targetGuildId, action: intent.action })
      });
      if (guildId !== targetGuildId) return;
      setPending({ action: intent.action, confirmationId: reviewed.confirmationId });
      setPreview(reviewed);
      setMessages((items) => [...items, { role: "assistant", content: reviewed.summary, pending: true }]);
    } catch (err) {
      setError(err.message);
      setMessages((items) => [...items, { role: "assistant", content: `Action not prepared: ${err.message}` }]);
    } finally {
      setBusy(false);
    }
  }

  async function confirmAction() {
    if (!pending) return;
    const targetGuildId = guildId;
    setBusy(true);
    setError("");
    try {
      const result = await request("/actions/execute", {
        method: "POST",
        body: JSON.stringify({ guildId: targetGuildId, action: pending.action, confirmationId: pending.confirmationId })
      });
      if (result.result?.setting) await loadGuildSetting(result.result.setting, targetGuildId);
      if (result.result?.operationId) {
        const operationId = result.result.operationId;
        setOperationProgress({ ...result.result, guildId: targetGuildId, status: "running" });
        void pollOperation(targetGuildId, operationId);
      }
      if (guildId === targetGuildId) {
        setMessages((items) => [...items, {
          role: "assistant",
          content: `${result.summary}\nVerified by Discord: ${JSON.stringify(result.result)}`
        }]);
        setPending(null);
        setPreview(null);
      }
      await loadOverview();
    } catch (err) {
      if (guildId === targetGuildId) {
        setError(err.message);
        setPending(null);
        setPreview(null);
        if (tab === "assistant") setMessages((items) => [...items, { role: "assistant", content: `Action failed: ${err.message}` }]);
      }
    } finally {
      setBusy(false);
    }
  }

  async function toggleModule(module) {
    setError("");
    try {
      await prepareAction({
        type: "module_setting", moduleId: module.id, enabled: !module.enabled,
        threshold: module.threshold, mitigation: module.action
      });
    } catch (err) {
      setError(err.message);
    }
  }

  async function saveModule(module, settings) {
    setError("");
    try {
      await prepareAction({
        type: "module_setting", moduleId: module.id, enabled: settings.enabled,
        threshold: settings.threshold, mitigation: settings.action
      });
    } catch (err) {
      setError(err.message);
    }
  }

  async function searchMembers(event) {
    event.preventDefault();
    const targetGuildId = guildId;
    try {
      const results = await request(`/guild/${targetGuildId}/members?q=${encodeURIComponent(query)}`);
      if (guildId !== targetGuildId) return;
      setMembers(results);
      setMembersGuildId(targetGuildId);
    } catch (err) {
      setError(err.message);
    }
  }

  async function sendComposer(event) {
    event.preventDefault();
    const targetGuildId = guildId;
    const action = composer.type === "dm"
      ? { type: "dm", memberId: composer.memberId, message: composer.message }
      : {
        type: "announcement", channelId: composer.channelId,
        attachmentFileIds: composer.attachmentFileIds ?? [],
        ...(composer.message ? { message: composer.message } : {}),
        ...(composer.embedTitle || composer.embedDescription ? {
          embed: {
            ...(composer.embedTitle ? { title: composer.embedTitle } : {}),
            ...(composer.embedDescription ? { description: composer.embedDescription } : {}),
            color: composer.embedColor
          }
        } : {})
      };
    try {
      const reviewed = await request("/actions/preview", {
        method: "POST", body: JSON.stringify({ guildId: targetGuildId, action })
      });
      if (guildId !== targetGuildId) return;
      setPending({ action, confirmationId: reviewed.confirmationId });
      setPreview(reviewed);
    } catch (err) {
      setError(err.message);
    }
  }

  if (!user) {
    return <main className="login-shell">
      <div className="login-card">
        <div className="brand-mark">I<span>♛</span></div>
        <p className="eyebrow">SECURE SERVER OPERATIONS</p>
        <h1>INFINOX</h1>
        <p className="brand-slogan">BEYOND LIMITS.</p>
        <p className="muted">Premium command center for the servers you manage.</p>
        {error && <p className="error">{error}</p>}
        <button className="button button-gold wide" onClick={handleLogin}>Continue with Discord <span>↗</span></button>
        <p className="fineprint">Discord OAuth · No bot tokens in your browser</p>
      </div>
    </main>;
  }

  const modules = currentOverview?.modules ?? [];
  const operationalCount = modules.filter((module) => module.operational).length;
  const activePage = NAV_SECTIONS.flatMap((section) => section.items.map(([key, label]) => ({ section, key, label })))
    .find((page) => page.key === tab);
  const activeSection = activePage?.label ?? "INFINOX";

  return <div className="app-shell" dir={language === "ar" ? "rtl" : "ltr"} lang={language}>
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark small">I<span>•</span></div><div><b>INFINOX 👑</b><small>BEYOND LIMITS.</small></div></div>
      <div className="side-label">COMMAND</div>
      <nav>
        {NAV_SECTIONS.map((section) => <div className="nav-section" key={section.id}>
          <button className={`nav-section-toggle ${activePage?.section.id === section.id ? "section-active" : ""}`}
            aria-expanded={Boolean(expandedSections[section.id])}
            onClick={() => setExpandedSections((current) => ({ ...current, [section.id]: !current[section.id] }))}>
            <span>{section.icon}</span><b>{language === "ar" ? ({
              "overview-section": "نظرة عامة", "security-section": "الأمان", "management-section": "إدارة الخادم",
              "community-section": "المجتمع", "automation-section": "الأتمتة", "files-section": "مركز الملفات",
              "assistant-section": "المساعد الذكي", "settings-section": "السجلات والإعدادات"
            })[section.id] : section.title}</b><i>{expandedSections[section.id] ? "−" : "+"}</i>
          </button>
          {expandedSections[section.id] && <div className="nav-section-items">
            {section.items.map(([key, label]) => <button key={key} className={`nav-subitem ${tab === key ? "selected" : ""}`}
              onClick={() => { setTab(key); setExpandedSections((current) => ({ ...current, [section.id]: true })); }}>
              {label}{key === "security" && <small>{operationalCount}/16</small>}
            </button>)}
          </div>}
        </div>)}
      </nav>
      <div className="side-bottom"><div className={`connection ${overview ? "online" : ""}`}><i />{overview ? "Gateway connected" : "Connecting to server"}</div><span className="fineprint">INFINOX · BEYOND LIMITS.</span></div>
    </aside>

    <main className="main">
      <header className="topbar">
        <div className="crumb"><span>INFINOX</span><b>/</b>{activeSection}</div>
        <div className="top-actions">
          <select className="mobile-page-select" aria-label="Dashboard page" value={tab} onChange={(event) => setTab(event.target.value)}>
            {NAV_SECTIONS.flatMap((section) => section.items.map(([key, label]) => <option value={key} key={key}>{section.title} · {label}</option>))}
          </select>
          <select aria-label="Select server" value={guildId} onChange={(event) => {
            setGuildId(event.target.value);
            setOverviewGuildId("");
            setResourcesGuildId("");
            setMembersGuildId("");
            setActivityGuildId("");
            setMembers([]);
            setActivityData({ events: [], actions: [], hasMoreEvents: false, hasMoreActions: false });
            setQuery("");
            setOperationProgress(null);
            setPending(null);
            setPreview(null);
            setClarificationContext("");
            setMessages([{ role: "assistant", content: "INFINOX AI is ready. Describe a server action in Arabic or English; sensitive changes are reviewed before they run." }]);
            setComposer({ type: "dm", memberId: "", channelId: "", message: "" });
            setStructure((current) => ({
              ...current, selectedChannelId: "", selectedRoleId: "", selectedMemberId: "",
              selectedMemberIds: [], permissionTargetId: "", allow: [], deny: []
            }));
          }}>
            <option value="">Select a server</option>
            {guilds.filter((guild) => guild.botPresent).map((guild) => <option value={guild.id} key={guild.id}>{guild.name}</option>)}
          </select>
          <button className="language-toggle" onClick={() => { const next = language === "ar" ? "en" : "ar"; setLanguage(next); localStorage.setItem("joker-language", next); }}>{language === "ar" ? "EN" : "عربي"}</button>
          <span className="user-chip">{user.username}</span>
          <button className="icon-button" title="Sign out" onClick={handleLogout}>↗</button>
        </div>
      </header>

      <div className="content">
        {error && <div className="error-banner"><span>{error}</span><button onClick={() => setError("")}>×</button></div>}
        {operationProgress?.guildId === guildId && <div className="operation-progress">
          <div><b>Bulk role operation · {operationProgress.status.replaceAll("_", " ")}</b>
            <span>{operationProgress.completed}/{operationProgress.total} processed · {operationProgress.succeeded} succeeded · {operationProgress.failed} failed · {operationProgress.protectedCount} protected or unchanged</span></div>
          <progress value={operationProgress.completed} max={Math.max(operationProgress.total, 1)} />
        </div>}
        {!selectedGuild ? <section className="empty-state"><div className="empty-icon">◇</div><h2>Choose a connected server</h2><p>Invite the bot to a server where you have Manage Server permission, then select it here.</p></section> :
          <>
            <div className="page-heading">
              <div><p className="eyebrow">{language === "ar" ? "إدارة الخادم" : "SERVER CONTROL"} / {selectedGuild.name.toUpperCase()}</p><h1>{activeSection}</h1><p className="muted">{language === "ar" ? "عمليات Discord مباشرة مع مراجعة قبل التغييرات الحساسة." : "Real-time Discord operations with review before sensitive changes."}</p></div>
              <div className="server-badge"><span className="pulse" /> LIVE GATEWAY</div>
            </div>

            {(tab === "overview" || tab === "stats" || tab === "bot-status") && <Overview overview={currentOverview} onNavigate={setTab} mode={tab} />}
            {(tab === "security" || tab === "automation-moderation" || tab.startsWith("security:")) &&
              <Security modules={tab.startsWith("security:") ? modules.filter((item) => item.id === tab.slice(9)) : modules} onToggle={toggleModule} onSave={saveModule} />}
            {tab === "assistant" && <Assistant messages={messages} prompt={prompt} setPrompt={setPrompt} sendPrompt={sendPrompt} busy={busy} onSuggestion={setPrompt} />}
            {tab === "members" && <MemberManagement key={guildId} members={currentMembers} resources={currentResources} query={query} setQuery={setQuery} onSearch={searchMembers} onPrepare={prepareAction} />}
            {["channels", "roles", "permissions"].includes(tab) && <StructureManager
              mode={tab} structure={structure} setStructure={setStructure} resources={currentResources} members={currentMembers}
              query={query} setQuery={setQuery} onSearch={searchMembers} onPrepare={async (action) => {
                try { await prepareAction(action); } catch (err) { setError(err.message); }
              }} />}
            {["welcome", "auto-roles", "auto-role-assignment"].includes(tab) && <GuildSettingsPanel
              key={`${guildId}-welcome`} setting="welcome" value={currentFeatureSettings.welcome} resources={currentResources}
              onSave={saveGuildSetting} mode={tab} />}
            {tab === "verification" && <GuildSettingsPanel key={`${guildId}-verification`} setting="verification" value={currentFeatureSettings.verification} resources={currentResources} onSave={saveGuildSetting} onPost={() => postPanel("verification_panel_post")} />}
            {tab === "tickets" && <GuildSettingsPanel key={`${guildId}-tickets`} setting="tickets" value={currentFeatureSettings.tickets} resources={currentResources} onSave={saveGuildSetting} onPost={() => postPanel("ticket_panel_post")} />}
            {tab === "suggestions" && <SuggestionCenter key={`${guildId}-suggestions`} value={currentFeatureSettings.suggestions} resources={currentResources} onSave={saveGuildSetting} onSubmit={submitSuggestion} />}
            {tab === "announcements" && <MessageStudio composer={{ ...composer, type: "announcement" }} setComposer={setComposer} onSubmit={sendComposer} channels={currentResources.channels} members={currentMembers} files={currentFiles.files} announcementOnly />}
            {tab === "recent-activity" || tab === "security-logs" || tab === "audit-logs" ?
              <Activity activity={currentActivity} loading={activityGuildId !== guildId} onLoadMore={() => loadActivity(true)} filter={tab} /> : null}
            {tab === "dashboard-settings" && <DashboardSettings language={language} setLanguage={setLanguage} />}
            {tab === "account-settings" && <AccountSettings user={user} onLogout={handleLogout} />}
            {tab === "notifications" && <GuildSettingsPanel setting="notifications" value={currentFeatureSettings.notifications} resources={currentResources} onSave={saveGuildSetting} />}
            {tab === "custom-commands" && <CustomCommandsPanel key={guildId} commands={loadCustomCommands} channels={currentResources.channels} onPrepare={prepareAction} />}
            {tab === "scheduled-messages" && <ScheduledMessagesPanel key={guildId} channels={currentResources.channels} loadItems={loadScheduledMessages} onPrepare={prepareAction} />}
            {tab.startsWith("file") || tab.startsWith("download-") ? <FileCenterPanel key={guildId} guildId={guildId} request={request} csrf={csrf} mode={tab} loadFiles={refreshFiles} onPrepare={prepareAction} /> : null}
          </>}
      </div>
    </main>
    {preview && <div className="modal-backdrop" role="presentation">
      <section className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <div className="modal-symbol">!</div><p className="eyebrow">REVIEW REQUIRED</p><h2 id="confirm-title">Confirm this action</h2>
        <p className="confirm-summary" dir={isArabic(preview.summary) ? "rtl" : "auto"}><b>{currentOverview?.guild.name ?? selectedGuild?.name}</b> · {preview.summary}</p>
        {preview.action?.message && <blockquote>{preview.action.message}</blockquote>}
        {preview.action?.embed && <blockquote><b>{preview.action.embed.title}</b>{preview.action.embed.description ? `\n${preview.action.embed.description}` : ""}</blockquote>}
        <p className="fineprint">Target and permissions were checked. The action is executed only after confirmation and verified against Discord.</p>
        <div className="modal-actions"><button className="button button-quiet" onClick={() => { setPending(null); setPreview(null); }}>Cancel</button><button className="button button-gold" disabled={busy} onClick={confirmAction}>{busy ? "Working…" : "Confirm & execute"}</button></div>
      </section>
    </div>}
  </div>;
}

function PanelTitle({ title, subtitle }) {
  return <div className="panel-title"><div><h2>{title}</h2><p>{subtitle}</p></div></div>;
}

function Overview({ overview, onNavigate, mode }) {
  if (!overview) return <div className="loading">Connecting to Discord…</div>;
  const active = overview.modules.filter((module) => module.operational).length;
  if (mode === "stats") return <section className="panel">
    <PanelTitle title="Server statistics" subtitle="Live values from the connected Discord server." />
    <div className="stats-grid"><Stat label="MEMBERS" value={overview.stats.members.toLocaleString()} icon="♙" /><Stat label="CHANNELS" value={overview.stats.channels} icon="▤" /><Stat label="ROLES" value={overview.stats.roles} icon="◉" /><Stat label="ACTIVE PROTECTIONS" value={`${active}/16`} icon="⬡" accent /></div>
    <p className="muted">Server owner ID: {overview.guild.ownerId ?? "Private"} · Created: {overview.guild.createdAt ? new Date(overview.guild.createdAt).toLocaleDateString() : "Unavailable"}</p>
  </section>;
  if (mode === "bot-status") return <section className="panel">
    <PanelTitle title="Bot status" subtitle="Gateway readiness and live protection capability." />
    <div className="status-list">
      <div className="status-row"><span className={`status-dot ${overview.bot?.connected ? "on" : ""}`} /><span>Discord Gateway</span><small>{overview.bot?.connected ? "CONNECTED" : "OFFLINE"}</small></div>
      <div className="status-row"><span className="status-dot on" /><span>Signed-in server</span><small>{overview.guild.name}</small></div>
      <div className="status-row"><span className={`status-dot ${active ? "on" : ""}`} /><span>Operational protections</span><small>{active} / 16</small></div>
    </div>
    <button className="text-button" onClick={() => onNavigate("security")}>Review protections <span>→</span></button>
  </section>;
  return <>
    <div className="stats-grid">
      <Stat label="MEMBERS" value={overview.stats.members.toLocaleString()} icon="♙" />
      <Stat label="CHANNELS" value={overview.stats.channels} icon="▤" />
      <Stat label="ROLES" value={overview.stats.roles} icon="◉" />
      <Stat label="PROTECTIONS LIVE" value={`${active} / 16`} icon="⬡" accent />
    </div>
    <div className="overview-grid">
      <section className="panel protection-panel">
        <PanelTitle title="Protection status" subtitle="Operational status requires enabled settings, gateway events, intents, and bot permissions." />
        <div className="status-list">{overview.modules.slice(0, 8).map((module) => <div key={module.id} className="status-row"><span className={`status-dot ${module.operational ? "on" : ""}`} /><span>{module.name}</span><small>{module.operational ? "OPERATIONAL" : module.enabled ? "NEEDS SETUP" : "DISABLED"}</small></div>)}</div>
        <button className="text-button" onClick={() => onNavigate("security")}>Manage all 16 modules <span>→</span></button>
      </section>
      <section className="panel activity-panel">
        <PanelTitle title="Recent security activity" subtitle="Alerts from live Discord event monitoring." />
        <div className="compact-activity">{overview.events.slice(0, 5).map((event) => <div className="activity-row" key={event.id}><i className={`severity ${event.severity}`} /><div><b>{event.summary}</b><small>{event.module_id.replaceAll("_", " ")} · {new Date(event.created_at + "Z").toLocaleString()}</small></div></div>)}
          {overview.events.length === 0 && <p className="muted empty-copy">No detections recorded. Protection modules are disabled until configured.</p>}</div>
        <button className="text-button" onClick={() => onNavigate("activity")}>Open audit history <span>→</span></button>
      </section>
    </div>
    <section className="command-strip"><div><span className="sparkle">✳</span><span><b>INFINOX AI</b><small>Natural language · reviewed actions · English & العربية</small></span></div><button className="button button-outline" onClick={() => onNavigate("assistant")}>Open command center →</button></section>
  </>;
}

function Stat({ label, value, icon, accent }) {
  return <div className={`stat-card ${accent ? "stat-accent" : ""}`}><div><span>{label}</span><strong>{value}</strong></div><i>{icon}</i></div>;
}

function Security({ modules, onToggle, onSave }) {
  return <div className="security-grid">{modules.map((module) => <ModuleCard key={module.id} module={module} onToggle={onToggle} onSave={onSave} />)}</div>;
}

function ModuleCard({ module, onToggle, onSave }) {
  const [threshold, setThreshold] = useState(module.threshold);
  const [action, setAction] = useState(module.action);
  useEffect(() => { setThreshold(module.threshold); setAction(module.action); }, [module.threshold, module.action]);
  const supportsMitigation = ["anti_spam", "anti_scam", "anti_phishing", "anti_invite", "anti_mention"].includes(module.id);
  const updateThreshold = (key, value) => setThreshold((current) => ({ ...current, [key]: Number(value) }));
  return <article className={`module-card ${module.operational ? "module-live" : ""}`}>
    <div className="module-top"><span className={`status-dot ${module.operational ? "on" : ""}`} /><span className="module-id">{module.id.replaceAll("_", " ")}</span>
      <button className={`switch ${module.enabled ? "switch-on" : ""}`} aria-label={`${module.enabled ? "Disable" : "Enable"} ${module.name}`} onClick={() => onToggle(module)}><i /></button>
    </div>
    <h3>{module.name}</h3><p>{module.description}</p>
    <div className="module-status">{module.operational ? "OPERATIONAL" : module.enabled ? "ENABLED · CHECK SETUP" : "DISABLED"}</div>
    {(module.missingIntents.length > 0 || module.missingPermissions.length > 0) && <div className="module-warning">
      {module.missingIntents.length > 0 && <span>Gateway intents: {module.missingIntents.join(", ")}</span>}
      {module.missingPermissions.length > 0 && <span>Bot permissions: {module.missingPermissions.join(", ")}</span>}
    </div>}
    <div className="module-foot"><span>Threshold: {module.threshold.count} / {module.threshold.windowSeconds}s</span><span>{module.action.replace("_", " ")}</span></div>
    <details className="module-settings"><summary>Configure module</summary>
      <div className="threshold-grid">
        <label>EVENT COUNT<input type="number" min="1" max="100" value={threshold.count} onChange={(event) => updateThreshold("count", event.target.value)} /></label>
        <label>WINDOW (SEC)<input type="number" min="1" max="3600" value={threshold.windowSeconds} onChange={(event) => updateThreshold("windowSeconds", event.target.value)} /></label>
        <label>MIN ACCOUNT AGE (DAYS)<input type="number" min="0" max="3650" value={threshold.minAccountAgeDays} onChange={(event) => updateThreshold("minAccountAgeDays", event.target.value)} /></label>
        <label>MAX MENTIONS<input type="number" min="1" max="100" value={threshold.maxMentions} onChange={(event) => updateThreshold("maxMentions", event.target.value)} /></label>
        <label className="threshold-wide">ALERT CHANNEL ID<input value={threshold.alertChannelId} onChange={(event) => setThreshold((current) => ({ ...current, alertChannelId: event.target.value }))} placeholder="Optional Discord channel ID" /></label>
        <label className="threshold-wide">MITIGATION<select value={action} disabled={!supportsMitigation} onChange={(event) => setAction(event.target.value)}>
          <option value="alert">Alert only</option><option value="delete_message">Delete triggering message</option><option value="timeout">10-minute timeout</option>
        </select></label>
        <button className="button button-outline threshold-save" onClick={() => onSave(module, { enabled: module.enabled, threshold, action })}>Save settings</button>
      </div>
    </details>
  </article>;
}

function Assistant({ messages, prompt, setPrompt, sendPrompt, busy, onSuggestion }) {
  return <section className="assistant-layout">
    <div className="panel chat-panel">
      <div className="chat-heading"><div className="ai-orb">✳</div><div><h2>INFINOX AI</h2><p>Allowlisted Discord actions · Confirmation required</p></div><span className="online-label">ONLINE</span></div>
      <div className="chat-messages">{messages.map((message, index) => <div key={index} className={`chat-message ${message.role}`} dir={isArabic(message.content) ? "rtl" : "auto"}>
        <div className="message-label">{message.role === "assistant" ? "INFINOX AI" : "YOU"}</div><p>{message.content}</p>
      </div>)}</div>
      <form className="chat-form" onSubmit={sendPrompt}><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} dir={isArabic(prompt) ? "rtl" : "auto"} placeholder="Ask INFINOX to manage your server… / اكتب طلبك هنا" rows={2} maxLength={2000} />
        <div className="chat-bottom"><span>English & Arabic · No action runs without your confirmation</span><button className="button button-gold" disabled={busy || !prompt.trim()}>{busy ? "Thinking…" : "Prepare action"} <span>↑</span></button></div>
      </form>
    </div>
    <aside className="panel example-panel"><p className="eyebrow">TRY A COMMAND</p><h3>One clear instruction.</h3>
      {["Show server statistics", "Scan server security", "Close all text channels", "Enable anti-spam", "اقفل كل الرومات النصية"].map((item) => <button className="prompt-suggestion" key={item} onClick={() => onSuggestion(item)}><span>↳</span>{item}</button>)}
      <div className="safety-note"><span>◇</span><p>Actions use validated Discord IDs, permission and role-hierarchy checks, an explicit review step, and an audit record.</p></div>
    </aside>
  </section>;
}

function MessageStudio({ composer, setComposer, onSubmit, channels, members, files = [], announcementOnly = false }) {
  return <section className="panel message-studio">
    <PanelTitle title="Private messages & announcements" subtitle="Preview the exact recipient, channel, and complete message before delivery." />
    <form className="studio-form" onSubmit={onSubmit}>
      {!announcementOnly && <label>MESSAGE TYPE<select value={composer.type} onChange={(event) => setComposer({ ...composer, type: event.target.value })}><option value="dm">Private DM</option><option value="announcement">Channel announcement</option></select></label>}
      {composer.type === "dm" ? <label>MEMBER<select required value={composer.memberId} onChange={(event) => setComposer({ ...composer, memberId: event.target.value })}>
        <option value="">Search for members first</option>{members.map((member) => <option value={member.id} key={member.id}>{member.displayName} · {member.id}</option>)}
      </select></label>
        : <label>CHANNEL<select required value={composer.channelId} onChange={(event) => setComposer({ ...composer, channelId: event.target.value })}>
          <option value="">Select a channel</option>{channels.filter((channel) => [0, 5].includes(channel.type)).map((channel) => <option value={channel.id} key={channel.id}>#{channel.name}</option>)}
        </select></label>}
      <label>{composer.type === "dm" ? "MESSAGE" : "MESSAGE CONTENT (OPTIONAL WITH EMBED)"}<textarea required={composer.type === "dm"} maxLength={2000} rows={6} value={composer.message} onChange={(event) => setComposer({ ...composer, message: event.target.value })} placeholder="Write the complete message…" /></label>
      {composer.type === "announcement" && <>
        <label>EMBED TITLE<input maxLength={256} value={composer.embedTitle ?? ""} onChange={(event) => setComposer({ ...composer, embedTitle: event.target.value })} placeholder="Optional announcement title" /></label>
        <label>EMBED DESCRIPTION<textarea maxLength={4000} rows={4} value={composer.embedDescription ?? ""} onChange={(event) => setComposer({ ...composer, embedDescription: event.target.value })} placeholder="Optional formatted announcement" /></label>
        <label>EMBED COLOR<input type="color" value={composer.embedColor ?? "#c8a75e"} onChange={(event) => setComposer({ ...composer, embedColor: event.target.value })} /></label>
        {files.length > 0 && <fieldset className="role-permission-list"><legend>APK ATTACHMENTS · 8 MB TOTAL MAXIMUM</legend>{files.map((file) =>
          <label key={file.id}><input type="checkbox" checked={(composer.attachmentFileIds ?? []).includes(file.id)} onChange={(event) => {
            const existing = composer.attachmentFileIds ?? [];
            setComposer({ ...composer, attachmentFileIds: event.target.checked
              ? [...existing, file.id].slice(0, 5)
              : existing.filter((id) => id !== file.id) });
          }} />{file.filename} · {(file.size_bytes / 1024 / 1024).toFixed(2)} MB</label>)}</fieldset>}
      </>}
      <div className="studio-warning">Discord may reject DMs due to recipient privacy settings. Failed deliveries are reported; no retry or bulk send is performed.</div>
      <button className="button button-gold" disabled={!composer.message.trim()}>Review message before sending</button>
    </form>
  </section>;
}

function StructureManager({ mode, structure, setStructure, resources, members, query, setQuery, onSearch, onPrepare }) {
  if (mode === "channels") return <ChannelManager structure={structure} setStructure={setStructure} resources={resources} onPrepare={onPrepare} />;
  if (mode === "permissions") return <PermissionManager structure={structure} setStructure={setStructure} resources={resources} members={members} onPrepare={onPrepare} />;
  return <RoleManager structure={structure} setStructure={setStructure} resources={resources} members={members}
    query={query} setQuery={setQuery} onSearch={onSearch} onPrepare={onPrepare} />;
}

function ChannelManager({ structure, setStructure, resources, onPrepare }) {
  const update = (key, value) => setStructure((current) => ({ ...current, [key]: value }));
  const categories = resources.channels.filter((channel) => channel.type === 4);
  return <section className="panel">
    <PanelTitle title="Channel & category management" subtitle="Create, rename, lock, and delete channels or categories. Every Discord mutation requires a fresh preview and confirmation." />
    <form className="studio-form" onSubmit={(event) => {
      event.preventDefault();
      onPrepare({
        type: "create_channel", channelName: structure.channelName, channelType: structure.channelType,
        ...(structure.channelParentId ? { parentId: structure.channelParentId } : {})
      });
    }}>
      <label>CHANNEL TYPE<select value={structure.channelType} onChange={(event) => update("channelType", event.target.value)}><option value="text">Text</option><option value="voice">Voice</option><option value="category">Category</option></select></label>
      <label>CHANNEL OR CATEGORY NAME<input required maxLength={100} value={structure.channelName} onChange={(event) => update("channelName", event.target.value)} placeholder="announcements" /></label>
      {structure.channelType !== "category" && <label>PLACE IN CATEGORY<select value={structure.channelParentId} onChange={(event) => update("channelParentId", event.target.value)}><option value="">No category</option>{categories.map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}</select></label>}
      <button className="button button-outline">Review creation</button>
    </form>
    <div className="structure-divider" />
    <div className="studio-form">
      <label>SELECT CHANNEL OR CATEGORY<select value={structure.selectedChannelId} onChange={(event) => update("selectedChannelId", event.target.value)}><option value="">Choose a channel</option>{resources.channels.map((channel) => <option value={channel.id} key={channel.id}>{channel.type === 4 ? "▰ " : "#"}{channel.name}</option>)}</select></label>
      <label>RENAME TO<input maxLength={100} value={structure.renamedChannel} onChange={(event) => update("renamedChannel", event.target.value)} placeholder="new-channel-name" /></label>
      <div className="structure-actions">
        <button className="button button-outline" disabled={!structure.selectedChannelId || !structure.renamedChannel.trim()} onClick={() => onPrepare({ type: "rename_channel", channelId: structure.selectedChannelId, channelName: structure.renamedChannel })}>Review rename</button>
        <button className="button button-outline" disabled={!structure.selectedChannelId} onClick={() => onPrepare({ type: "lock_channel", channelId: structure.selectedChannelId })}>Review lock</button>
        <button className="button button-outline" disabled={!structure.selectedChannelId} onClick={() => onPrepare({ type: "unlock_channel", channelId: structure.selectedChannelId })}>Review unlock</button>
        <button className="button button-danger" disabled={!structure.selectedChannelId} onClick={() => onPrepare({ type: "delete_channel", channelId: structure.selectedChannelId })}>Review delete</button>
      </div>
    </div>
  </section>;
}

const ROLE_PERMISSIONS = ["ViewChannel", "SendMessages", "ReadMessageHistory", "EmbedLinks", "AttachFiles", "AddReactions", "Connect", "Speak", "UseApplicationCommands", "UseExternalEmojis", "CreatePublicThreads", "SendMessagesInThreads"];

function RoleManager({ structure, setStructure, resources, members, query, setQuery, onSearch, onPrepare }) {
  const [roleSearch, setRoleSearch] = useState("");
  const update = (key, value) => setStructure((current) => ({ ...current, [key]: value }));
  const editableRoles = resources.roles.filter((role) => role.position > 0 && !role.managed && !role.administrator &&
    role.name.toLowerCase().includes(roleSearch.toLowerCase()));
  const selectedRole = editableRoles.find((role) => role.id === structure.selectedRoleId);
  const togglePermission = (key, permission) => update(key, structure[key].includes(permission)
    ? structure[key].filter((value) => value !== permission)
    : [...structure[key], permission]);
  const toggleMember = (memberId) => update("selectedMemberIds", structure.selectedMemberIds.includes(memberId)
    ? structure.selectedMemberIds.filter((value) => value !== memberId)
    : [...structure.selectedMemberIds, memberId].slice(0, 500));
  return <section className="structure-layout">
    <div className="panel">
      <PanelTitle title="Create & configure roles" subtitle="Administrator permission is excluded. Managed, elevated, and protected roles are not editable." />
      <form className="studio-form" onSubmit={(event) => {
        event.preventDefault();
        onPrepare({ type: "create_role", roleName: structure.roleName, color: structure.roleColor, permissions: structure.rolePermissions });
      }}>
        <label>ROLE NAME<input required maxLength={100} value={structure.roleName} onChange={(event) => update("roleName", event.target.value)} placeholder="Community helper" /></label>
        <label>ROLE COLOR<input type="color" value={structure.roleColor} onChange={(event) => update("roleColor", event.target.value)} /></label>
        <fieldset className="role-permission-list"><legend>PERMISSIONS (Administrator unavailable)</legend>{ROLE_PERMISSIONS.map((permission) =>
          <label key={permission}><input type="checkbox" checked={structure.rolePermissions.includes(permission)} onChange={() => togglePermission("rolePermissions", permission)} />{permission}</label>)}</fieldset>
        <button className="button button-outline">Review role creation</button>
      </form>
    </div>
    <div className="panel">
      <PanelTitle title="Role assignment & bulk operations" subtitle="Bulk assignment shows an exact eligible-member count before confirmation; owners, admins, and members above hierarchy are protected." />
      <div className="studio-form">
        <label>SEARCH ROLES<input value={roleSearch} onChange={(event) => setRoleSearch(event.target.value)} placeholder="Filter roles" /></label>
        <label>SELECT ROLE<select value={structure.selectedRoleId} onChange={(event) => {
          update("selectedRoleId", event.target.value);
          const role = editableRoles.find((item) => item.id === event.target.value);
          update("editedRoleName", role?.name ?? "");
          update("editedRoleColor", role?.color ?? "#c8a75e");
          update("editedRolePermissions", ROLE_PERMISSIONS.filter((permission) => role?.permissions?.includes(permission)));
        }}><option value="">Choose editable role</option>{editableRoles.map((role) => <option value={role.id} key={role.id}>{role.name} · {role.position}</option>)}</select></label>
        <label>EDIT ROLE NAME<input maxLength={100} value={structure.editedRoleName} onChange={(event) => update("editedRoleName", event.target.value)} /></label>
        <label>EDIT ROLE COLOR<input type="color" value={structure.editedRoleColor} onChange={(event) => update("editedRoleColor", event.target.value)} /></label>
        <fieldset className="role-permission-list"><legend>EDIT SAFE PERMISSIONS</legend>{ROLE_PERMISSIONS.map((permission) =>
          <label key={permission}><input type="checkbox" checked={structure.editedRolePermissions.includes(permission)} onChange={() => togglePermission("editedRolePermissions", permission)} />{permission}</label>)}</fieldset>
        <div className="structure-actions">
          <button className="button button-outline" disabled={!selectedRole} onClick={() => onPrepare({
            type: "edit_role", roleId: structure.selectedRoleId,
            roleName: structure.editedRoleName, color: structure.editedRoleColor, permissions: structure.editedRolePermissions
          })}>Review role update</button>
          <button className="button button-danger" disabled={!selectedRole} onClick={() => onPrepare({ type: "delete_role", roleId: structure.selectedRoleId })}>Review role deletion</button>
        </div>
        <div className="structure-divider" />
        <label>MEMBER SEARCH<form className="search-row" onSubmit={onSearch}><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search at least 2 characters" /><button className="button button-outline">Search</button></form></label>
        <label>ONE MEMBER<select value={structure.selectedMemberId} onChange={(event) => update("selectedMemberId", event.target.value)}><option value="">Choose a member</option>{members.map((member) => <option value={member.id} key={member.id}>{member.displayName} · {member.id}</option>)}</select></label>
        <div className="structure-actions">
          <button className="button button-outline" disabled={!selectedRole || !structure.selectedMemberId} onClick={() => onPrepare({ type: "assign_role", roleId: structure.selectedRoleId, memberId: structure.selectedMemberId })}>Review assignment</button>
          <button className="button button-quiet" disabled={!selectedRole || !structure.selectedMemberId} onClick={() => onPrepare({ type: "remove_role", roleId: structure.selectedRoleId, memberId: structure.selectedMemberId })}>Review removal</button>
        </div>
        <label>BULK TARGET<select value={structure.bulkScope} onChange={(event) => update("bulkScope", event.target.value)}><option value="selected">Selected members</option><option value="all">All eligible server members</option></select></label>
        {structure.bulkScope === "selected" && <div className="member-checklist">{members.map((member) => <label key={member.id}><input type="checkbox" checked={structure.selectedMemberIds.includes(member.id)} onChange={() => toggleMember(member.id)} disabled={member.administrator} />{member.displayName}{member.administrator ? " · protected admin" : ""}</label>)}
          {!members.length && <span className="muted">Search for members above to select recipients.</span>}</div>}
        <div className="structure-actions"><button className="button button-gold" disabled={!selectedRole || (structure.bulkScope === "selected" && !structure.selectedMemberIds.length)} onClick={() => onPrepare({
          type: "bulk_role", operation: "assign", roleId: structure.selectedRoleId,
          scope: structure.bulkScope, ...(structure.bulkScope === "selected" ? { memberIds: structure.selectedMemberIds } : {})
        })}>Preview bulk assignment</button><button className="button button-quiet" disabled={!selectedRole || (structure.bulkScope === "selected" && !structure.selectedMemberIds.length)} onClick={() => onPrepare({
          type: "bulk_role", operation: "remove", roleId: structure.selectedRoleId,
          scope: structure.bulkScope, ...(structure.bulkScope === "selected" ? { memberIds: structure.selectedMemberIds } : {})
        })}>Preview bulk removal</button></div>
      </div>
    </div>
  </section>;
}

function PermissionManager({ structure, setStructure, resources, members, onPrepare }) {
  const update = (key, value) => setStructure((current) => ({ ...current, [key]: value }));
  const permissions = ROLE_PERMISSIONS;
  const togglePermission = (key, permission) => setStructure((current) => {
    const otherKey = key === "allow" ? "deny" : "allow";
    return current[key].includes(permission)
      ? { ...current, [key]: current[key].filter((item) => item !== permission) }
      : { ...current, [key]: [...current[key], permission], [otherKey]: current[otherKey].filter((item) => item !== permission) };
  });
  return <section className="panel">
    <PanelTitle title="Channel permission management" subtitle="Allow or deny individual permissions for a channel role or member; review before applying." />
    <div className="studio-form">
      <label>CHANNEL<select value={structure.selectedChannelId} onChange={(event) => update("selectedChannelId", event.target.value)}><option value="">Choose channel</option>{resources.channels.filter((channel) => channel.type !== 4).map((channel) => <option value={channel.id} key={channel.id}>#{channel.name}</option>)}</select></label>
      <label>TARGET TYPE<select value={structure.permissionTargetType ?? "role"} onChange={(event) => update("permissionTargetType", event.target.value)}><option value="role">Role</option><option value="member">Member</option></select></label>
      {structure.permissionTargetType === "member"
        ? <label>MEMBER<select value={structure.permissionTargetId} onChange={(event) => update("permissionTargetId", event.target.value)}><option value="">Choose searched member</option>{members.map((member) => <option value={member.id} key={member.id}>{member.displayName}</option>)}</select></label>
        : <label>ROLE<select value={structure.permissionTargetId} onChange={(event) => update("permissionTargetId", event.target.value)}><option value="">Choose role</option>{resources.roles.filter((role) => role.position > 0).map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>}
      <div className="permission-columns">{[["allow", "ALLOW"], ["deny", "DENY"]].map(([key, title]) => <fieldset key={key}><legend>{title}</legend>{permissions.map((permission) => <label key={permission}><input type="checkbox" checked={structure[key].includes(permission)} onChange={() => togglePermission(key, permission)} />{permission}</label>)}</fieldset>)}</div>
      <button className="button button-outline" disabled={!structure.selectedChannelId || !structure.permissionTargetId || (!structure.allow.length && !structure.deny.length)} onClick={() => onPrepare({
        type: "channel_permissions", channelId: structure.selectedChannelId, targetId: structure.permissionTargetId,
        targetType: structure.permissionTargetType ?? "role", allow: structure.allow, deny: structure.deny
      })}>Review permission update</button>
    </div>
  </section>;
}

function MemberManagement({ members, resources, query, setQuery, onSearch, onPrepare }) {
  const [actionError, setActionError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [roleId, setRoleId] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(10);
  const [unbanId, setUnbanId] = useState("");
  const selected = members.find((member) => member.id === selectedId);
  const safePrepare = async (action) => {
    setActionError("");
    try { await onPrepare(action); } catch (error) { setActionError(error.message); }
  };
  return <section className="panel">
    <PanelTitle title="Member management" subtitle="Search members, inspect assigned roles, and prepare moderation or role changes. The server validates protected accounts and hierarchy." />
    <form className="search-row" onSubmit={onSearch}><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search username or display name" /><button className="button button-gold">Search members</button></form>
    <div className="member-list">{members.map((member) => <button key={member.id} className={`member-row ${selectedId === member.id ? "member-selected" : ""}`} onClick={() => setSelectedId(member.id)}>
      <span className="avatar">{member.displayName.slice(0, 1).toUpperCase()}</span><span><b>{member.displayName}</b><small>@{member.username} · {member.id} · {member.roles?.map((role) => role.name).join(", ") || "No assigned roles"}</small></span><i>{member.administrator ? "PROTECTED ADMIN" : member.bot ? "BOT" : "MEMBER"}</i>
    </button>)}</div>
    {selected && <div className="member-action-panel">
      <h3>{selected.displayName}</h3>
      <p className="muted">Joined {selected.joinedAt ? new Date(selected.joinedAt).toLocaleString() : "unknown"} · Account created {new Date(selected.accountCreatedAt).toLocaleDateString()} · Timeout {selected.timeoutUntil ? `until ${new Date(selected.timeoutUntil).toLocaleString()}` : "none"}</p>
      <div className="studio-form">
        <label>ASSIGN OR REMOVE ROLE<select value={roleId} onChange={(event) => setRoleId(event.target.value)}><option value="">Choose role</option>{resources.roles.filter((role) => role.position > 0 && !role.managed && !role.administrator).map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
        <div className="structure-actions">
          <button className="button button-outline" disabled={!roleId} onClick={() => safePrepare({ type: "assign_role", memberId: selected.id, roleId })}>Review role assignment</button>
          <button className="button button-quiet" disabled={!roleId} onClick={() => safePrepare({ type: "remove_role", memberId: selected.id, roleId })}>Review role removal</button>
        </div>
        <label>TIMEOUT DURATION (MINUTES)<input type="number" min="1" max="40320" value={durationMinutes} onChange={(event) => setDurationMinutes(Number(event.target.value))} /></label>
        <div className="structure-actions">
          <button className="button button-outline" onClick={() => safePrepare({ type: "timeout", memberId: selected.id, durationMinutes })}>Review timeout</button>
          <button className="button button-quiet" onClick={() => safePrepare({ type: "remove_timeout", memberId: selected.id })}>Remove timeout</button>
          <button className="button button-danger" onClick={() => safePrepare({ type: "kick", memberId: selected.id })}>Review kick</button>
          <button className="button button-danger" onClick={() => safePrepare({ type: "ban", memberId: selected.id })}>Review ban</button>
        </div>
      </div>
    </div>}
    {actionError && <p className="error">{actionError}</p>}
    <div className="structure-divider" />
    <form className="search-row" onSubmit={(event) => { event.preventDefault(); safePrepare({ type: "unban", userId: unbanId }); }}>
      <input value={unbanId} onChange={(event) => setUnbanId(event.target.value)} placeholder="Discord user ID to unban" pattern="[0-9]{17,20}" required />
      <button className="button button-outline">Review unban</button>
    </form>
  </section>;
}

function GuildSettingsPanel({ setting, value, resources, onSave, onPost, mode }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [setting, value]);
  if (!draft) return <section className="panel"><div className="loading">Loading server settings…</div></section>;
  const update = (key, next) => setDraft((current) => ({ ...current, [key]: next }));
  const textChannels = resources.channels.filter((channel) => [0, 5].includes(channel.type));
  const categories = resources.channels.filter((channel) => channel.type === 4);
  const enabled = "enabled" in draft;
  return <section className="panel message-studio">
    <PanelTitle title={`${setting[0].toUpperCase()}${setting.slice(1)} settings`} subtitle="Changes are saved only after a permission-checked preview and confirmation." />
    <form className="studio-form" onSubmit={(event) => { event.preventDefault(); onSave(setting, draft); }}>
      {enabled && <label className="toggle-label"><input type="checkbox" checked={draft.enabled} onChange={(event) => update("enabled", event.target.checked)} />ENABLE {setting.toUpperCase()}</label>}
      {setting === "welcome" && <>
        <label>WELCOME CHANNEL<select value={draft.channelId} onChange={(event) => update("channelId", event.target.value)}><option value="">Choose a channel</option>{textChannels.map((channel) => <option value={channel.id} key={channel.id}>#{channel.name}</option>)}</select></label>
        <label>WELCOME MESSAGE<textarea rows={4} maxLength={1000} value={draft.template} onChange={(event) => update("template", event.target.value)} /></label>
        <p className="muted">Supported placeholders: {"{user}"}, {"{server}"}, {"{memberCount}"}. Mentions are disabled except for the joining member.</p>
        <label>HTTPS WELCOME IMAGE URL<input type="url" value={draft.imageUrl} onChange={(event) => update("imageUrl", event.target.value)} placeholder="https://…" /></label>
        <label>AUTOMATIC ROLE<select value={draft.autoRoleId} onChange={(event) => update("autoRoleId", event.target.value)}><option value="">No automatic role</option>{resources.roles.filter((role) => role.position > 0 && !role.managed && !role.administrator).map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
      </>}
      {setting === "verification" && <>
        <label>VERIFICATION CHANNEL<select value={draft.channelId} onChange={(event) => update("channelId", event.target.value)}><option value="">Choose a channel</option>{textChannels.map((channel) => <option value={channel.id} key={channel.id}>#{channel.name}</option>)}</select></label>
        <label>VERIFIED MEMBER ROLE<select value={draft.roleId} onChange={(event) => update("roleId", event.target.value)}><option value="">Choose a safe role</option>{resources.roles.filter((role) => role.position > 0 && !role.managed && !role.administrator).map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
        <label>VERIFICATION PROMPT<textarea rows={3} maxLength={1000} value={draft.prompt} onChange={(event) => update("prompt", event.target.value)} /></label>
      </>}
      {setting === "tickets" && <>
        <label>TICKET CATEGORY<select value={draft.categoryId} onChange={(event) => update("categoryId", event.target.value)}><option value="">Choose a category</option>{categories.map((channel) => <option value={channel.id} key={channel.id}>{channel.name}</option>)}</select></label>
        <label>SUPPORT ROLE<select value={draft.supportRoleId} onChange={(event) => update("supportRoleId", event.target.value)}><option value="">No support role</option>{resources.roles.filter((role) => role.position > 0).map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
        <label>TICKET PANEL CHANNEL<select value={draft.panelChannelId} onChange={(event) => update("panelChannelId", event.target.value)}><option value="">Choose a channel</option>{textChannels.map((channel) => <option value={channel.id} key={channel.id}>#{channel.name}</option>)}</select></label>
        <label>PANEL TITLE<input maxLength={100} value={draft.title} onChange={(event) => update("title", event.target.value)} /></label>
        <label>SUPPORT DESCRIPTION<textarea rows={3} maxLength={1000} value={draft.description} onChange={(event) => update("description", event.target.value)} /></label>
      </>}
      {setting === "notifications" && <>
        <label>SECURITY ALERT CHANNEL<select value={draft.alertChannelId} onChange={(event) => update("alertChannelId", event.target.value)}><option value="">Dashboard-only alerts</option>{textChannels.map((channel) => <option value={channel.id} key={channel.id}>#{channel.name}</option>)}</select></label>
      </>}
      <button className="button button-gold">Review and save settings</button>
    </form>
    {onPost && <div className="structure-divider" />}
    {onPost && <button className="button button-outline" disabled={!draft.enabled} onClick={onPost}>Review and publish panel</button>}
    {mode && <p className="fineprint">Automatic roles are assigned only on member join and only when the configured role passes bot hierarchy checks.</p>}
  </section>;
}

function SuggestionCenter({ value, resources, onSave, onSubmit }) {
  const [message, setMessage] = useState("");
  if (!value) return <section className="panel"><div className="loading">Loading suggestions settings…</div></section>;
  return <div className="structure-layout">
    <GuildSettingsPanel setting="suggestions" value={value} resources={resources} onSave={onSave} />
    <section className="panel message-studio">
      <PanelTitle title="Submit a suggestion" subtitle="The suggestion is reviewed and sent to the configured channel with voting reactions." />
      <form className="studio-form" onSubmit={(event) => { event.preventDefault(); onSubmit(event, message); }}>
        <label>SUGGESTION<textarea required maxLength={2000} rows={5} value={message} onChange={(event) => setMessage(event.target.value)} /></label>
        <button className="button button-gold" disabled={!value.enabled}>Review suggestion</button>
      </form>
    </section>
  </div>;
}

function DashboardSettings({ language, setLanguage }) {
  return <section className="panel message-studio"><PanelTitle title="Dashboard settings" subtitle="Preferences are stored in this browser and do not change Discord permissions." />
    <label className="studio-form">INTERFACE LANGUAGE<select value={language} onChange={(event) => { setLanguage(event.target.value); localStorage.setItem("joker-language", event.target.value); }}><option value="en">English</option><option value="ar">العربية</option></select></label></section>;
}

function AccountSettings({ user, onLogout }) {
  return <section className="panel message-studio"><PanelTitle title="Account settings" subtitle="Discord identity used for dashboard authorization." />
    <div className="account-summary"><b>{user.username}</b><code>{user.id}</code><span>OAuth session · server permissions are rechecked on every request.</span></div>
    <button className="button button-quiet" onClick={onLogout}>Sign out of INFINOX</button></section>;
}

function CustomCommandsPanel({ commands, channels, onPrepare }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ commandName: "", response: "", channelId: "" });
  const [error, setError] = useState("");
  useEffect(() => { commands().then(setItems); }, []);
  const prepare = async (action) => {
    setError("");
    try { await onPrepare(action); } catch (err) { setError(err.message); }
  };
  return <section className="panel">
    <PanelTitle title="Custom text commands" subtitle="Create literal text responses using !name commands. Arbitrary code is never executed; responses are mention-safe and rate-limited." />
    <form className="studio-form" onSubmit={(event) => { event.preventDefault(); void prepare({ type: "custom_command_save", ...form }); }}>
      <label>COMMAND NAME<input required minLength={2} maxLength={32} pattern="[a-zA-Z0-9_-]+" value={form.commandName} onChange={(event) => setForm({ ...form, commandName: event.target.value.toLowerCase() })} placeholder="rules" /></label>
      <label>RESPONSE CHANNEL<select value={form.channelId} onChange={(event) => setForm({ ...form, channelId: event.target.value })}><option value="">Reply in command channel</option>{channels.filter((channel) => [0, 5].includes(channel.type)).map((channel) => <option value={channel.id} key={channel.id}>#{channel.name}</option>)}</select></label>
      <label>RESPONSE TEXT<textarea required maxLength={2000} rows={4} value={form.response} onChange={(event) => setForm({ ...form, response: event.target.value })} /></label>
      {error && <p className="error">{error}</p>}
      <button className="button button-gold">Review and save command</button>
    </form>
    <div className="audit-table">{items.map((item) => <div className="audit-row" key={item.command_name}>
      <span className="status-dot on" /><b>!{item.command_name}</b><span>{item.response}</span>
      <button className="button button-danger" onClick={() => void prepare({ type: "custom_command_delete", commandName: item.command_name })}>Review delete</button>
    </div>)}</div>
  </section>;
}

function ScheduledMessagesPanel({ channels, loadItems, onPrepare }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ channelId: "", message: "", scheduledAt: "" });
  const [error, setError] = useState("");
  useEffect(() => { loadItems().then(setItems); }, []);
  const prepare = async (action) => {
    setError("");
    try { await onPrepare(action); } catch (err) { setError(err.message); }
  };
  return <section className="panel message-studio">
    <PanelTitle title="Scheduled messages" subtitle="Messages are stored durably and delivered after the scheduled time. Confirm both the channel and complete message." />
    <form className="studio-form" onSubmit={(event) => { event.preventDefault(); void prepare({ type: "schedule_message", ...form, scheduledAt: new Date(form.scheduledAt).toISOString() }); }}>
      <label>CHANNEL<select required value={form.channelId} onChange={(event) => setForm({ ...form, channelId: event.target.value })}><option value="">Choose channel</option>{channels.filter((channel) => [0, 5].includes(channel.type)).map((channel) => <option value={channel.id} key={channel.id}>#{channel.name}</option>)}</select></label>
      <label>DELIVERY TIME<input required type="datetime-local" value={form.scheduledAt} onChange={(event) => setForm({ ...form, scheduledAt: event.target.value })} /></label>
      <label>MESSAGE<textarea required maxLength={2000} rows={5} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} /></label>
      {error && <p className="error">{error}</p>}
      <button className="button button-gold">Review scheduled message</button>
    </form>
    <div className="audit-table">{items.map((item) => <div className="audit-row" key={item.id}>
      <span className={`outcome ${item.status === "sent" ? "success" : item.status === "failed" ? "failed" : ""}`}>●</span>
      <b>{item.status}</b><span>{item.message}</span><small>{new Date(item.scheduled_at).toLocaleString()}</small>
      {item.status === "pending" && <button className="button button-quiet" onClick={() => void prepare({ type: "cancel_scheduled_message", scheduleId: item.id })}>Cancel</button>}
    </div>)}</div>
  </section>;
}

function FileCenterPanel({ guildId, request, csrf, mode, loadFiles, onPrepare }) {
  const [data, setData] = useState({ files: [], stats: { count: 0, bytes: 0, downloads: 0 } });
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function refresh() { setData(await loadFiles()); }
  useEffect(() => { refresh(); }, [guildId]);
  async function upload(event) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/guild/${guildId}/files`, {
        method: "POST", body: file,
        headers: {
          "Content-Type": "application/vnd.android.package-archive",
          "X-CSRF-Token": csrf,
          "X-File-Name": encodeURIComponent(file.name)
        }
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "APK upload failed.");
      setFile(null);
      event.target.reset();
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  }
  async function createDownloadLink(fileId) {
    try {
      const result = await request(`/guild/${guildId}/files/${fileId}/link`, {
        method: "POST", body: JSON.stringify({})
      });
      await navigator.clipboard.writeText(`${location.origin}${result.url}`);
      setError(`Authenticated download link copied. Expires ${new Date(result.expiresAt).toLocaleString()}.`);
    } catch (err) { setError(err.message); }
  }
  const formatBytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return <section className="panel">
    <PanelTitle title="Private APK file center" subtitle="APK files are stored outside the public web root. Downloads require the same authenticated session and expire after 15 minutes." />
    <div className="stats-grid file-stat-grid"><Stat label="FILES" value={data.stats.count} icon="⌑" /><Stat label="STORAGE" value={formatBytes(data.stats.bytes)} icon="⇧" /><Stat label="DOWNLOADS" value={data.stats.downloads} icon="↓" /></div>
    <form className="studio-form" onSubmit={upload}>
      <label>APK FILE<input type="file" accept=".apk,application/vnd.android.package-archive" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
      <button className="button button-gold" disabled={!file || busy}>{busy ? "Uploading…" : "Upload APK"}</button>
    </form>
    {error && <p className="muted file-message">{error}</p>}
    <div className="audit-table">{data.files.map((item) => <div className="audit-row file-row" key={item.id}>
      <span className="status-dot on" /><b>{item.filename}</b><span>{formatBytes(item.size_bytes)} · {item.download_count} downloads</span>
      {mode === "files" || mode === "file-management" ? <div className="structure-actions">
        <button className="button button-outline" onClick={() => createDownloadLink(item.id)}>Create secure link</button>
        <button className="button button-danger" onClick={() => onPrepare({ type: "delete_file", fileId: item.id })}>Review delete</button>
      </div> : null}
      {mode === "download-links" && <button className="button button-outline" onClick={() => createDownloadLink(item.id)}>Create secure link</button>}
    </div>)}</div>
  </section>;
}

function Activity({ activity, loading, onLoadMore, filter }) {
  const events = filter === "audit-logs" ? [] : activity.events;
  const actions = filter === "security-logs" ? [] : activity.actions;
  return <section className="panel activity-page">
    <PanelTitle title="Security & audit history" subtitle="Dashboard actions and detections are stored in the local SQLite database." />
    {loading && <p className="muted">Loading activity…</p>}
    <h3 className="subheading">Security events</h3>
    <div className="audit-table">{events.map((event) => <div className="audit-row" key={`e-${event.id}`}><span className={`severity ${event.severity}`} /><b>{event.module_id.replaceAll("_", " ")}</b><span>{event.summary}</span><small>{new Date(event.created_at + "Z").toLocaleString()}</small></div>)}
      {!events.length && <p className="muted empty-copy">No security events have been recorded.</p>}</div>
    <h3 className="subheading">Dashboard actions</h3>
    <div className="audit-table">{actions.map((action) => <div className="audit-row" key={`a-${action.id}`}><span className={`outcome ${action.outcome}`}>●</span><b>{action.action.replaceAll("_", " ")}</b><span>{action.target}</span><small>{action.outcome} · {new Date(action.created_at + "Z").toLocaleString()}</small></div>)}
      {!actions.length && <p className="muted empty-copy">No dashboard actions yet.</p>}</div>
    {(activity.hasMoreEvents || activity.hasMoreActions) && <button className="button button-outline" onClick={onLoadMore}>Load older activity</button>}
  </section>;
}

createRoot(document.getElementById("root")).render(<App />);
