export type UiLang = "he" | "en";

export type UiTheme = "system" | "light" | "dark" | "warm";

export type LeadStatusId = "new" | "open" | "in_progress" | "won" | "lost";

export type CatalogUiId = "inbox" | "faq";

export type CapabilityUiId = "booking" | "reservations" | "documents";

export type BookingStanceUiId = "passive" | "proactive";

/** Operator copy for the CRM (leads v2). Placeholders like `{n}`, `{h}`, `{stage}`,
 * `{when}`, `{actor}` and `{time}` are filled with `fillUi`. */
export type CrmCopy = {
  stages: Record<"new" | "talking" | "qualified" | "link_sent" | "pending" | "won" | "postponed" | "lost" | "not_relevant", string>;
  /** "{campaign}" */
  campaignReply: string;
  wonByCapability: Record<string, string>;
  tabs: Record<"needs" | "cold" | "active" | "won" | "closed" | "all", string>;
  cols: { lead: string; stage: string; stand: string; followUp: string; last: string };
  reasons: Record<"handoff" | "approval" | "reminder" | "cold", string>;
  reasonsLong: Record<"handoff" | "approval" | "reminder" | "cold", string>;
  /** Acting on an open handoff / approval task in the lead view (was the Inbox). */
  task: Record<"approve" | "decline" | "reschedule" | "note" | "notePlaceholder" | "send" | "modeBot" | "modeDirect" | "guide" | "guidePlaceholder" | "guideHint" | "sendToBot" | "direct" | "directPlaceholder" | "directHint" | "sendToCustomer" | "botSummary" | "awaitingCustomer" | "awaitingHint" | "altSlot" | "altSlotPlaceholder" | "altStart" | "altEnd" | "sent" | "failed", string>;
  cta: { handoff: string; approval: string; reminder: string; cold: string; coldPhone: string };
  them: string; us: string; windowLeft: string; windowClosed: string; windowClosedNote: string; conversationClosed: string;
  auto: string; manual: string; autoReasons: Record<string, string>; revived: string;
  snooze: string; snooze1: string; snooze3: string; snooze7: string; snoozed: string;
  nextStep: string; noNextStep: string; nextPresets: [string, string, string]; nextPickDate: string; nextTime: string; nextSave: string; nextPlaceholder: string; markDone: string; markDoneHint: string; nextSaved: string; markedDone: string;
  notes: string; notesHint: string; addNote: string; saveNote: string; saveHint: string; pin: string; unpin: string; deleteNote: string;
  tabsLead: { chat: string; activity: string; details: string };
  timelineFilters: { all: string; notes: string; stages: string; requests: string };
  timeline: Record<string, string>;
  lostReasons: string[]; notRelevantReasons: string[]; reasonPrompt: string;
  stageSet: string; undo: string; openFull: string; close: string; message: string; openLead: string; changeStage: string; moreActions: string; channelFilter: string;
  needsEmptyTitle: string; needsEmpty: string; coldEmptyTitle: string; coldEmpty: string; emptyTitle: string; empty: string; loadFailed: string; retry: string;
  selected: string; bulkStage: string; bulkSnooze: string; bulkRead: string; bulkUnread: string; bulkCampaign: string; clearSelection: string;
  keysHint: string; search: string;
  digestTitle: string; digestBlurb: string; digestEnabled: string; digestHour: string;
  digestFeatureOff: string; saved: string;
  digestSector: string; digestSectorAuto: string;
  digestSectorNames: { general: string; hospitality: string; appointments: string };
  digestConnect: string; digestConnectOpen: string; digestConnectedTo: string;
  digestDisconnect: string; digestNoPlatformNumber: string;
  digestWhatsAppTitle: string; digestSettingsTitle: string; digestStatusOn: string; digestStatusOff: string;
  digestStepCopy: string; digestStepSend: string; digestCopy: string; digestCopied: string;
  digestCodeExpiry: string; digestNewCode: string; digestRefresh: string; digestPreview: string; digestConnectIntro: string;
  alertsTitle: string; alertsBlurb: string; alertsEnabled: string; alertApprovals: string; alertHandoffs: string;
  alertsNeedConnect: string; quietHoursEnabled: string; quietFrom: string; quietTo: string; quietMode: string;
  quietModeNames: { hold: string; digest: string };
  /** WhatsApp replies from the platform number to the owner. */
  digestConnected: string; digestCodeInvalid: string; digestPhoneTaken: string; digestStopped: string;
};

export type UiCopy = {
  product: string;
  nav: {
    home: string;
    setup: string;
    chat: string;
    leads: string;
    inbox: string;
    channels: string;
    ops: string;
    admin: string;
    team: string;
    digest: string;
    agent: string;
    clients: string;
    documents: string;
    campaigns: string;
    clientSources: string;
  };
  langToggle: { he: string; en: string; uiLanguage: string };
  themeToggle: { appearance: string; system: string; light: string; dark: string; warm: string };
  navGroups: { workspace: string; automation: string; manage: string };
  plan: { title: string; active: string; blurb: string; usage: string };
  actingAs: string;
  stopActing: string;
  admin: {
    tenantsTab: string;
    demosTab: string;
    code: string;
    website: string;
    created: string;
    expires: string;
    notStarted: string;
    leads: string;
    messages: string;
    viewAs: string;
    empty: string;
    statusDraft: string;
    statusProvisioning: string;
    statusActive: string;
    statusExpired: string;
    /** "expires {when}" on the acting-as chip. */
    actingExpires: string;
    clientSources: string;
    /** Tenant row action: open the client campaigns add-on settings. */
    campaigns: string;
  };
  page: {
    homeTitle: string;
    homeBlurb: string;
    homeSetup: string;
    homeChat: string;
    setupTitle: string;
    setupBlurb: string;
    chatTitle: string;
    chatBlurb: string;
    leadsTitle: string;
    inboxTitle: string;
    inboxBlurb: string;
    channelsTitle: string;
    opsTitle: string;
    adminTitle: string;
    teamTitle: string;
    teamBlurb: string;
    signInTitle: string;
    signInBlurb: string;
    clerkMissing: string;
    noAccessTitle: string;
    noAccessBlurb: string;
    noAccessHint: string;
    activating: string;
    alreadySignedInTitle: string;
    alreadySignedInBlurb: string;
    switchAccountHint: string;
  };
  flow: {
    start: string;
    afterDone: string;
    needFields: string;
    transitions: string;
    currentStage: string;
    progress: string;
  };
  stages: Record<string, string>;
  /** Labels for lead schema field keys. Unknown tenant keys fall back to a humanised key. */
  leadFields: Record<string, string>;
  /** Known meeting kinds. Tenants supply free text, so unknown values pass through humanised. */
  requestKinds: Record<string, string>;
  intents: Record<string, string>;
  stageTypes: Record<string, string>;
  convoStatus: Record<string, string>;
  restartPolicy: Record<string, string>;
  actions: Record<string, string>;
  pagination: {
    showing: string;
    page: string;
    perPage: string;
    prev: string;
    next: string;
  };
  channels: {
    statusConnected: string;
    statusDisconnected: string;
    connectStepsTitle: string;
    stepConnect: string;
    stepVerify: string;
    stepLive: string;
    allConnections: string;
    whatsAppPrimary: string;
    connectedSuccess: string;
    instagramConnectedSuccess: string;
    facebookConnectedSuccess: string;
    blurb: string;
    liveCount: string;
    healthOkTitle: string;
    healthOkBody: string;
    healthOkPill: string;
    healthPartialTitle: string;
    healthPartialBody: string;
    healthPartialPill: string;
    healthNoneTitle: string;
    healthNoneBody: string;
    healthNonePill: string;
    healthCount: string;
    healthLiveBody: string;
    healthLivePill: string;
    emptyNote: string;
    manageChannel: string;
    incomingReplies: string;
    paymentHint: string;
    paymentGuide: string;
    repliesEyebrow: string;
    connectPrompt: string;
    pagePickerTitle: string;
    pagePickerHint: string;
    pagePickerEmpty: string;
    pagePickerSubmit: string;
    pagePickerFailed: string;
    pagePickerExpired: string;
    notConnectedHint: string;
    identity: string;
    actions: string;
    agentRepliesTitle: string;
    agentRepliesHint: string;
    agentRepliesSwitch: string;
    agentRepliesOn: string;
    agentRepliesOff: string;
    channelAgentReplies: string;
    agentRepliesCol: string;
    agentRepliesSaveFailed: string;
    pauseTitle: string;
    pauseHint: string;
    pausePlaceholder: string;
    pauseAdd: string;
    pauseRemove: string;
    pauseInvalid: string;
    pauseEmpty: string;
  };
  /** Last WhatsApp billing result saved on the channel. Shared by templates and channels. */
  whatsappPayment: {
    active: string;
    missing: string;
    unpaid: string;
    failed: string;
    unknown: string;
    noAttempt: string;
    attemptAt: string;
  };
  demo: {
    testCustomerName: string;
    leadProfile: string;
    simulateAs: string;
    agentContext: string;
    openFullLead: string;
    activeNow: string;
    noLeadSelected: string;
    contactInfo: string;
    banner: string;
    impersonate: string;
    impersonatePhone: string;
    impersonateHint: string;
    impersonateRecent: string;
    impersonateInvalid: string;
  };
  home: {
    quickSetup: string;
    quickChat: string;
    quickLeads: string;
    quickChannels: string;
    tenantLabel: string;
    journeyTitle: string;
    journeyBlurb: string;
    stepSetup: string;
    stepChannels: string;
    stepChat: string;
    stepLeads: string;
    ctaConnect: string;
    whatsappOk: string;
    whatsappOff: string;
    greetMorning: string;
    greetAfternoon: string;
    greetEvening: string;
    summaryNeeds: string;
    summaryOne: string;
    summaryClear: string;
    viewAll: string;
    allClearTitle: string;
    allClearBody: string;
    coldLink: string;
    upcomingTitle: string;
    /** Panel title by the tenant's one enabled capability; `upcomingTitle` when it runs several. */
    upcomingByCapability: Record<string, string>;
    upcomingEmpty: string;
    upcomingPending: string;
    upcomingApproved: string;
    pipelineTitle: string;
    pipelineEmpty: string;
    weekTitle: string;
    metricNeeds: string;
    metricNeedsNote: string;
    metricNewLeads: string;
    metricAgentReplies: string;
    metricActive: string;
    metricActiveNote: string;
    metricHandoffs: string;
    metricPeriodWeek: string;
    attentionTitle: string;
    clientsNeedsBadge: string;
    clientsNeedsDetail: string;
    activityTitle: string;
    activityTitleMonth: string;
    activityKicker: string;
    activityPeriodWeek: string;
    activityPeriodMonth: string;
    activityInProgress: string;
    activityInProgressHint: string;
    activityAxisLeads: string;
    activityCurrentWeek: string;
    activityPriorWeek: string;
    activityCurrentMonth: string;
    activityPriorMonth: string;
    activityNew: string;
    activityWon: string;
    recentTitle: string;
    recentEmpty: string;
    tryChat: string;
    youWrote: string;
    agentWrote: string;
    agentTitle: string;
    agentBlurb: string;
    agentBlurbPaused: string;
    agentActive: string;
    agentPaused: string;
    agentChannelsLive: string;
    agentChannelsOff: string;
    agentChannelConnected: string;
    agentConnectWhatsApp: string;
    agentConnectInstagram: string;
    agentConnectMessenger: string;
    agentPersonaStyle: string;
    agentPersonaName: string;
    agentPersonaGender: string;
    agentPersonaTone: string;
    agentPersonaLength: string;
    agentManage: string;
    agentTry: string;
    agentStatReplies: string;
    agentStatNeeds: string;
  };
  common: {
    save: string;
    saving: string;
    next: string;
    back: string;
    extract: string;
    extracting: string;
    empty: string;
    pending: string;
    demo: string;
    delete: string;
    confirmDeleteDemo: string;
    showDemoLeads: string;
    name: string;
    channel: string;
    status: string;
    stage: string;
    visit: string;
    intent: string;
    openLead: string;
    noLeads: string;
    nothingWaiting: string;
    comingSoon: string;
    connectWhatsApp: string;
    reconnectWhatsApp: string;
    connectInstagram: string;
    reconnectInstagram: string;
    connectFacebook: string;
    reconnectFacebook: string;
    instagram: string;
    whatsapp: string;
    facebook: string;
    instagramProfile: string;
    zernioMissing: string;
    connectedNumber: string;
    accountId: string;
    createTenant: string;
    tenantName: string;
    tenantPhone: string;
    ownerEmail: string;
    openAsTenant: string;
    zernioGateTitle: string;
    zernioGateSender: string;
    zernioGateAdd: string;
    zernioGateRemove: string;
    zernioGateEmpty: string;
    zernioGateFormat: string;
    zernioGateHintProduction: string;
    zernioGateHintPreview: string;
    zernioGateHintLocal: string;
    account: string;
    signOut: string;
    backToSignIn: string;
    visitsWaiting: string;
    captured: string;
    conversation: string;
    flow: string;
    advanced: string;
    customers: string;
    newChat: string;
    knowledge: string;
    business: string;
    done: string;
    editDetails: string;
    visitsTab: string;
    decisionsTab: string;
    meetingsTab: string;
    noVisits: string;
    noDecisions: string;
    noMeetings: string;
    details: string;
    close: string;
    cancel: string;
    stepOf: string;
    enabled: string;
    disabled: string;
    on: string;
    off: string;
    approve: string;
    decline: string;
    send: string;
    sending: string;
    need: string;
    phone: string;
    email: string;
    version: string;
    menu: string;
    search: string;
    all: string;
    live: string;
    lastActive: string;
    staff: string;
    saveFailed: string;
  };
  status: Record<LeadStatusId, string>;
  roles: {
    lead: string;
    agent: string;
    human: string;
  };
  chat: {
    emptyThread: string;
    placeholder: string;
    waitingHuman: string;
    pausedForHuman: string;
    startNew: string;
    noIntro: string;
    flowLabel: string;
    languageLabel: string;
    sendFailed: string;
    fileTooLarge: string;
    today: string;
    yesterday: string;
  };
  onboard: {
    tabs: { knowledge: string; business: string; flow: string; digest: string; done: string };
    agentLanguageLegend: string;
    agentLanguageHint: string;
    knowledgeHint: string;
    knowledgePlaceholder: string;
    dropzoneIdle: string;
    dropzoneBusy: string;
    dropInvalid: string;
    extractFailed: string;
    noLlm: string;
    saveFailed: string;
    businessHint: string;
    fieldName: string;
    fieldPhone: string;
    fieldIntro: string;
    fieldIntroPlaceholder: string;
    fieldIntroHint: string;
    fieldAddress: string;
    fieldAddressPlaceholder: string;
    fieldHours: string;
    fieldHoursPlaceholder: string;
    fieldBookingRequest: string;
    fieldBookingApproved: string;
    fieldBookingRejected: string;
    templatesHint: string;
    fieldIdleDays: string;
    idleHint: string;
    doneHint: string;
    catalogLegend: string;
    capabilitiesLegend: string;
    capabilitiesHint: string;
    bookingStanceLegend: string;
    collectLegend: string;
    collectHint: string;
    timeAlwaysCollected: string;
    reservationCollectLegend: string;
    reservationCollectHint: string;
    reservationDatesAlways: string;
    reservationCustomField: string;
    reservationCustomFieldHint: string;
    reservationAddField: string;
    reservationSubmitModeLegend: string;
    reservationSubmitModeHitl: string;
    reservationSubmitModeHitlBlurb: string;
    reservationSubmitModeLink: string;
    reservationSubmitModeLinkBlurb: string;
    reservationBookingLinkLegend: string;
    reservationBookingLinkHint: string;
    reservationBookingLinkInvalid: string;
    reservationSendLinkTemplateLegend: string;
    reservationSendLinkTemplateHint: string;
    filledFields: string;
    insertToken: string;
  };
  catalog: Record<CatalogUiId, { title: string; blurb: string }>;
  capabilities: Record<CapabilityUiId, { title: string; blurb: string }>;
  bookingStance: Record<BookingStanceUiId, { title: string; blurb: string }>;
  chatLanguage: Record<"multi" | "en" | "he", { title: string; blurb: string }>;
  bookingCollect: Record<string, { title: string; blurb: string }>;
  reservationCollect: Record<string, { title: string; blurb: string }>;
  mailbox: {
    eyebrow: string;
    tabAll: string;
    tabUnread: string;
    emptyList: string;
    emptyThread: string;
    search: string;
    waitingBanner: string;
    waitingCta: string;
    nextStep: string;
    noNextStep: string;
    toLeads: string;
    youWrote: string;
    agentWrote: string;
  };
  inbox: {
    decisionLegend: string;
    approveOption: string;
    needInfoOption: string;
    notePlaceholder: string;
    complete: string;
    bookingApproval: string;
    reservationApproval: string;
    tasksWaiting: string;
    emptyHint: string;
    generalTask: string;
    openChat: string;
    reason: string;
    summaryTitle: string;
    summaryEmpty: string;
    summaryWhen: string;
    summaryIntent: string;
    declineNoteLabel: string;
    declineNotePlaceholder: string;
    customReplyLabel: string;
    customReplyPlaceholder: string;
    newConversation: string;
    startConversation: string;
    reopenConversation: string;
    startDisabledHint: string;
    conversationEnded: string;
    reopenDisabledHint: string;
    decisionsLockedHint: string;
    decisionLogAction: string;
    decisionLogWhen: string;
    decisionLogActor: string;
    decisionLogApproved: string;
    decisionLogDeclined: string;
    decisionLogRescheduled: string;
    decisionLogApprovedByCustomer: string;
    decisionLogActorAdmin: string;
    decisionLogActorCustomer: string;
    decisionLogActorAutomatic: string;
    decisionLogActorGlobalAdmin: string;
    decisionLogPreviousSlot: string;
    decisionLogEmpty: string;
    taskEnteredAt: string;
    taskDecidedAt: string;
    taskDecidedBy: string;
    linkSent: string;
    linkSentHint: string;
    markRead: string;
    markUnread: string;
    staffPlaceholder: string;
    historyTitle: string;
    waitingTitle: string;
    taskOpen: string;
    taskResolved: string;
    updateDecision: string;
    currentDecision: string;
    changeDecision: string;
    awaitingCustomer: string;
    awaitingCustomerHint: string;
    customerConfirmed: string;
    reasons: Record<string, string>;
  };
  meeting: {
    approve: string;
    decline: string;
    reschedule: string;
    alternativeSlotLabel: string;
    alternativeSlotPlaceholder: string;
    visitDefault: string;
    approved: string;
    rejected: string;
  };
  reservation: {
    approve: string;
    decline: string;
    reschedule: string;
    checkIn: string;
    checkOut: string;
    guests: string;
    unit: string;
    alternativeCheckInLabel: string;
    alternativeCheckOutLabel: string;
    approved: string;
    rejected: string;
  };
  ops: {
    catalogLegend: string;
    afterDoneLegend: string;
    ignoreMessages: string;
    restartFlow: string;
    fallbackStage: string;
    fallbackStageLabel: string;
    noneOption: string;
    hitlLegend: string;
    allowHuman: string;
    stagesLegend: string;
    intentsLegend: string;
    ownersNeverSee: string;
  };
  errors: {
    createFailed: string;
    createdClaimOnSignIn: string;
    connectFailed: string;
    noAgent: string;
    noTenant: string;
    forbidden: string;
  };
  team: {
    inviteEmail: string;
    inviteRole: string;
    inviteSend: string;
    members: string;
    pendingInvites: string;
    roleOwner: string;
    roleAdmin: string;
    roleMember: string;
    promote: string;
    demote: string;
    remove: string;
    editMember: string;
    cancelEdit: string;
    revoke: string;
    loadFailed: string;
    empty: string;
    inviteClaimOnSignIn: string;
    pageEyebrow: string;
    viewAsRole: string;
    viewingAs: string;
    exitPreview: string;
    rolesStat: string;
    pendingMark: string;
    roleCards: Record<"owner" | "admin" | "member", { body: string; meta: string }>;
    overviewEyebrow: string;
    overviewTitle: string;
    overviewBody: string;
    activeMembers: string;
    pendingStat: string;
    pendingReady: string;
    pendingWaiting: string;
    invitedShort: string;
    inviteTitle: string;
    inviteHint: string;
    peopleEyebrow: string;
    peopleTitle: string;
    peopleHint: string;
    search: string;
    shownCount: string;
    roleColumn: string;
    noMatches: string;
    rolesEyebrow: string;
    rolesTitle: string;
    manageRoles: string;
    closeRoles: string;
    createRole: string;
    pickRole: string;
    newRoleHint: string;
    roleName: string;
    saveRole: string;
    deleteRole: string;
    roleLocked: string;
    roleInUse: string;
    screensLegend: string;
    actionsLegend: string;
    screenLabels: Record<
      "home" | "inbox" | "leads" | "clients" | "agent" | "campaigns" | "setup" | "channels" | "team" | "digest" | "documents",
      string
    >;
    actionLabels: Record<
      "crm.reply" | "crm.decide" | "channels.manage" | "team.invite" | "team.roles" | "campaigns.send" | "documents.request" | "agent.edit",
      string
    >;
  };
  crm: CrmCopy;
  legal: {
    privacy: string;
    /** The service agreement (הסכם התקשרות), signed by the tenant owner. */
    agreement: string;
    /** Shown under sign-in / sign-up: "{before}<privacy>{after}". */
    consentBefore: string;
    consentAfter: string;
    /** Shown above the Hebrew-only legal texts when the UI is in English. */
    hebrewOnly: string;
    backToApp: string;
    /** Owner-only acceptance screen before the CRM (/accept-agreement). */
    accept: {
      title: string;
      blurb: string;
      checkbox: string;
      submit: string;
      signOut: string;
      error: string;
      scrollHint: string;
      expand: string;
      collapse: string;
    };
    /** Legal documents page (/legal), linked from the avatar menu. */
    card: {
      title: string;
      version: string;
      acceptedOn: string;
      by: string;
      view: string;
      notAccepted: string;
    };
  };
  persona: {
    title: string;
    blurb: string;
    stepStyle: string;
    stepTune: string;
    stepPreview: string;
    presets: Record<
      "warm_concierge" | "precise_short" | "premium_formal" | "upbeat_sales",
      { name: string; tagline: string }
    >;
    customBadge: string;
    identity: string;
    style: string;
    agentName: string;
    agentNameHint: string;
    agentNamePlaceholder: string;
    gender: string;
    genderHint: string;
    genderOptions: Record<"female" | "male", string>;
    tone: string;
    toneOptions: Record<"friendly" | "professional" | "cheerful" | "direct", string>;
    length: string;
    lengthOptions: Record<"short" | "medium" | "auto", string>;
    lengthExample: Record<"short" | "medium" | "auto", string>;
    formality: string;
    formalityOptions: Record<"casual" | "formal", string>;
    emoji: string;
    emojiOptions: Record<"none" | "light", string>;
    rules: string;
    rulesHint: string;
    rulePlaceholder: string;
    addRule: string;
    removeRule: string;
    rulesLeft: string;
    previewTitle: string;
    previewHint: string;
    previewRun: string;
    previewRunning: string;
    previewStale: string;
    previewNoLlm: string;
    previewSlowDown: string;
    previewFailed: string;
    previewHandoff: string;
    previewQuota: string;
    previewFixRules: string;
    issue: Record<"too_long" | "too_many" | "override" | "unknown_value", string>;
    nameOverride: string;
    previewSamples: Record<"pricing" | "vague" | "complaint", string>;
    previewLangToggle: string;
    unsaved: string;
    discard: string;
    save: string;
    saving: string;
    saved: string;
    saveFailed: string;
    /** Settings → demo: try the saved persona in a real chat. */
    tryTitle: string;
    tryHint: string;
    tryInChat: string;
    saveAndTry: string;
    tryNow: string;
    /** Demo → settings: strip showing which persona is live. */
    liveStyle: string;
    changeStyle: string;
  };
  /** Tenant CRM clients (client campaigns PR 2): admin connect screen and the Clients tab. */
  clientSources: {
    /** The tenant's own list, details and new-source screens. */
    screens: {
      cancel: string;
      saving: string;
      searchPlaceholder: string;
      allTypes: string;
      noMatches: string;
      listBlurb: string;
      empty: string;
      colType: string;
      colUpdated: string;
      backToList: string;
      backToSource: string;
      newTitle: string;
      pickType: string;
      csvHint: string;
      crmHint: string;
      steps: Record<"file" | "mapping" | "review", string>;
      dropTitle: string;
      dropHint: string;
      changeFile: string;
      reading: string;
      /** "{rows}", "{columns}" */
      fileFacts: string;
      previewTitle: string;
      mappingHint: string;
      colColumn: string;
      colExample: string;
      colField: string;
      notUsed: string;
      customField: string;
      customName: string;
      identity: string;
      identityHint: string;
      /** "{field}" */
      identityFixed: string;
      /** "{columns}" */
      missingColumns: string;
      name: string;
      nameHint: string;
      updateExisting: string;
      updateExistingHint: string;
      delta: Record<"created" | "updated" | "unchanged" | "kept" | "missing" | "duplicate" | "missing_phone" | "invalid_phone" | "missing_identity", string>;
      problems: Record<"duplicate" | "missing_phone" | "invalid_phone" | "missing_identity", string>;
      skippedRows: string;
      /** "{n}", "{problem}" */
      skippedRow: string;
      nothingToSave: string;
      campaignNote: string;
      next: string;
      previous: string;
      checking: string;
      saveNew: string;
      saveVersion: string;
      upload: string;
      /** "{name}" */
      uploadTitle: string;
      rename: string;
      contactsInSource: string;
      /** "{n}" */
      mappedFields: string;
      mappingTitle: string;
      mappingChangeHint: string;
      versionsTitle: string;
      colVersion: string;
      colFile: string;
      colUploaded: string;
      colRows: string;
      colAdded: string;
      colUpdatedCount: string;
      colSkipped: string;
      versionStatuses: Record<"applying" | "synced" | "active" | "superseded", string>;
      campaignsTitle: string;
      noCampaigns: string;
      newCampaign: string;
      applying: string;
      resume: string;
      errors: Record<"empty" | "too_large" | "too_many_rows" | "too_many_columns" | "unclosed_quote" | "no_rows" | "not_text" | "file_required" | "bad_mapping" | "missing_columns" | "identity_locked" | "no_usable_rows" | "not_found" | "busy" | "phone_required" | "name_required" | "duplicate_field" | "bad_custom_field" | "identity_not_mapped" | "sync_failed" | "failed", string>;
      mapping: {
        save: string;
        saved: string;
        locked: string;
        lockedIdentity: string;
        /** "{fields}" */
        dropWarning: string;
        columnLocked: string;
        /** "{names}" */
        fieldInUse: string;
      };
      /** Matching the fields of a connected CRM. */
      crmMapping: {
        intro: string;
        load: string;
        loading: string;
        loadHint: string;
        /** "{detail}" */
        loadFailed: string;
        search: string;
        colColumn: string;
        colSamples: string;
        colFilled: string;
        colType: string;
        /** "{n}" "{total}" */
        filledOf: string;
        types: Record<"text" | "date" | "number" | "flag", string>;
        /** "{n}" */
        sensitive: string;
        sensitiveHint: string;
        hidden: string;
        empty: string;
        /** "{fields}" */
        dropWarning: string;
        saved: string;
      };
      clients: {
        title: string;
        all: string;
        statuses: Record<"synced" | "new" | "updated" | "skipped" | "no_phone" | "invalid_phone" | "shared_phone" | "contacted" | "removed", string>;
        /** "skipped" on a CSV source. */
        unchanged: string;
        /** "{n}" */
        notStored: string;
        search: string;
        status: string;
        version: string;
        allVersions: string;
        /** "{n}" */
        versionN: string;
        field: string;
        value: string;
        clear: string;
        colVersion: string;
        yes: string;
        edit: string;
        remove: string;
        restore: string;
        /** "{name}" */
        editTitle: string;
        editHint: string;
        edited: string;
        identityLocked: string;
        /** "{name}" */
        removeConfirm: string;
        empty: string;
        noMatches: string;
        noName: string;
        nameLabel: string;
        phoneLabel: string;
        save: string;
        errors: Record<"not_found" | "busy" | "changed" | "name_required" | "phone_invalid" | "field_locked" | "failed", string>;
      };
      review: {
        title: string;
        hint: string;
        conflictsTitle: string;
        conflictsHint: string;
        mine: string;
        source: string;
        allMine: string;
        allSource: string;
        emptyValue: string;
        removedTitle: string;
        removedHint: string;
        /** "{n}", "{total}" */
        more: string;
        apply: string;
      };
    };
    statuses: Record<"idle" | "syncing" | "ok" | "error", string>;
    stats: Record<"synced" | "created" | "updated" | "skipped" | "noPhone" | "invalidPhone" | "duplicatePhone", string>;
    confidence: Record<"high" | "medium_high" | "medium" | "low", string>;
    admin: {
      title: string;
      /** Back from a tenant's sources to the admin index of sources. */
      back: string;
      /** Back from the sources index to /admin. */
      backAdmin: string;
      blurb: string;
      indexTitle: string;
      indexBlurb: string;
      indexEmpty: string;
      colTenant: string;
      colSources: string;
      colName: string;
      colContacts: string;
      colLastSync: string;
      noSources: string;
      open: string;
      sources: string;
      empty: string;
      /** Header / empty CTA: add another CRM source. */
      connect: string;
      edit: string;
      cancel: string;
      remove: string;
      removing: string;
      removed: string;
      /** "{name}" */
      removeConfirm: string;
      kind: string;
      label: string;
      labelHint: string;
      credentials: string;
      keepCredentials: string;
      /** The Smart NPV key is already saved in Documents settings and is reused. */
      sharedCredentials: string;
      storeRaw: string;
      freezeAfterFirstSync: string;
      config: string;
      configHint: string;
      save: string;
      saving: string;
      saved: string;
      test: string;
      testing: string;
      /** "{n}" clients on the first page. */
      testOk: string;
      testMore: string;
      testFields: string;
      syncNow: string;
      syncing: string;
      syncQueued: string;
      syncDone: string;
      status: string;
      lastSync: string;
      never: string;
      lastError: string;
      contacts: string;
      sampleTitle: string;
      sampleMore: string;
      phoneOk: string;
      phoneBad: string;
      phoneMissing: string;
      errors: Record<"unknown_kind" | "bad_credentials" | "bad_config" | "credentials_required" | "not_found" | "bad_json" | "failed", string>;
    };
    page: {
      title: string;
      blurb: string;
      search: string;
      confidenceLabel: string;
      confidenceAll: string;
      confidenceNone: string;
      dealFrom: string;
      dealTo: string;
      filter: string;
      clear: string;
      cols: { name: string; phone: string; dealDate: string; source: string };
      linkedLead: string;
      phoneMissing: string;
      phoneInvalid: string;
      empty: string;
      emptyFiltered: string;
      syncNow: string;
      syncing: string;
      syncQueued: string;
      syncDone: string;
      syncFailed: string;
      /** "{when}" */
      lastSync: string;
      never: string;
      /** "{n}" */
      total: string;
      prev: string;
      next: string;
    };
  };
  /** Clients screen: CRM clients and their document collection. */
  clientsUi: {
    title: string;
    blurb: string;
    inList: string;
    waiting: string;
    listTitle: string;
    listOf: string;
    fileShort: string;
    search: string;
    tabs: Record<"needs" | "invited" | "collecting" | "done" | "all", string>;
    showTest: string;
    hideTest: string;
    hiddenTest: string;
    testMode: string;
    testChip: string;
    clientChip: string;
    states: Record<"needs_you" | "waiting_id" | "collecting" | "complete" | "invited" | "stopped" | "not_started", string>;
    taskReview: string;
    taskAdvisor: string;
    taskInviteNoStart: string;
    taskInviteUnknown: string;
    /** Row chip for an invited client with no file yet. */
    invite: Record<"sending" | "invited" | "reminded" | "started" | "escalated" | "unknown" | "stoppedClient" | "stoppedRejected", string>;
    nextWaveReady: string;
    stuck: string;
    progress: string;
    waveOf: string;
    lastHeard: string;
    never: string;
    empty: Record<"needs" | "invited" | "collecting" | "done" | "all", string>;
    emptySearch: string;
    pickTitle: string;
    pickBody: string;
    back: string;
    openChat: string;
    noChat: string;
    prev: string;
    next: string;
    pageOf: string;
    notFound: string;
    detail: {
      reviewTitle: string;
      reviewBody: string;
      approve: string;
      approved: string;
      returnFiles: string;
      advisorTitle: string;
      replyLabel: string;
      replyPlaceholder: string;
      replySend: string;
      replySent: string;
      openChatInstead: string;
      waitingIdTitle: string;
      waitingIdBody: string;
      notStartedTitle: string;
      notStartedBody: string;
      notStartedNoChat: string;
      invitedTitle: string;
      invitedBody: string;
      remindedBody: string;
      startedTitle: string;
      startedBody: string;
      stoppedClientTitle: string;
      stoppedClientBody: string;
      stoppedRejectedTitle: string;
      stoppedRejectedBody: string;
      inviteNoStartTitle: string;
      inviteUnknownTitle: string;
      inviteHandled: string;
      inviteHandledDone: string;
      inviteHandledBody: string;
      inviteTimeline: string;
      inviteSentAt: string;
      inviteReminderAt: string;
      inviteStartedAt: string;
      stuckTitle: string;
      stuckBody: string;
      nextWaveTitle: string;
      nextWaveBody: string;
      openNextWave: string;
      nextWaveSent: string;
      completeTitle: string;
      completeBody: string;
      waves: string;
      waveDone: string;
      waveCurrent: string;
      waveNext: string;
      waveLater: string;
      waveLockedBody: string;
      docsCount: string;
      progressTitle: string;
      progressApproved: string;
      docsHeading: string;
      docsHint: string;
      groupApproved: string;
      reviewReadyTitle: string;
      reviewReadyBody: string;
      reviewGapTitle: string;
      reviewGapBody: string;
      journal: string;
      fileDetails: string;
      openChatNamed: string;
      approvedMark: string;
      askedLabel: string;
      requestSentSub: string;
      markReceived: string;
      uploadFile: string;
      uploadSaved: string;
      journalAsked: string;
      journalMarked: string;
      fixMark: string;
      rejectOne: string;
      askMark: string;
      notReceived: string;
      received: string;
      missing: string;
      requested: string;
      view: string;
      files: string;
      requestDocs: string;
      requestTitle: string;
      requestHint: string;
      requestSearch: string;
      requestOpen: string;
      requestSend: string;
      requestTemplate: string;
      requestTemplateFree: string;
      requestTemplatePick: string;
      requestTemplateNew: string;
      requestTemplateEmpty: string;
      requestPreview: string;
      requestNone: string;
      requestSent: string;
      returnTitle: string;
      returnHint: string;
      returnPick: string;
      returnNote: string;
      returnNotePlaceholder: string;
      returnSend: string;
      returnNeedNote: string;
      returnSent: string;
      cancel: string;
      close: string;
      log: string;
      logEmpty: string;
      sideDocs: string;
      sideChat: string;
      sideActivity: string;
      logStatus: Record<"uploaded" | "stored" | "rejected", string>;
      returnedNote: string;
      crm: string;
      chatTitle: string;
      dealDate: string;
      failed: string;
      fileOf: string;
    };
  };
  documentsUi: {
    title: string;
    settingsTitle: string;
    settingsBlurb: string;
    enabled: string;
    baseUrl: string;
    apiKey: string;
    /** The Smart NPV key is entered on the client source, not here. */
    keyOnSources: string;
    apiKeyHint: string;
    unrecognizedIntro: string;
    unrecognizedIntroHint: string;
    syncNow: string;
    syncing: string;
    syncHint: string;
    syncNeedKey: string;
    syncStarted: string;
    syncDone: string;
    syncDoneFailed: string;
    syncFailed: string;
    syncAuthFailed: string;
    testOnlyWarning: string;
    testPhones: string;
    testPhonesHint: string;
    maxRejectTries: string;
    maxRejectTriesHint: string;
    rejectCooldownMinutes: string;
    rejectCooldownMinutesHint: string;
    rules: string;
    rulesHint: string;
    invite: {
      title: string;
      blurb: string;
      toggle: string;
      toggleHint: string;
      displayName: string;
      displayNameHint: string;
      templates: string;
      opener: string;
      reminder: string;
      status: Record<"approved" | "pending" | "rejected" | "missing" | "no_whatsapp" | "error", string>;
      notApprovedWarning: string;
      noNameWarning: string;
      testModeNote: string;
      stats: Record<"invited" | "started" | "waiting" | "handedOff" | "stopped", string>;
    };
    editor: {
      stagesTitle: string;
      stagesHint: string;
      collectionTitle: string;
      collectionHint: string;
      addStage: string;
      addWave: string;
      moveUp: string;
      moveDown: string;
      remove: string;
      nameHe: string;
      nameEn: string;
      id: string;
      idHint: string;
      documentsTitle: string;
      documentsHint: string;
      addDocument: string;
      checks: string;
      checkKind: string;
      addCheck: string;
      checkOps: Record<"field_present" | "matches_profile" | "date_within_months" | "prior_calendar_months" | "min_items", string>;
      checkSentence: Record<"field_present" | "matches_profile" | "date_within_months" | "prior_calendar_months" | "min_items", string>;
      checkField: string;
      checkProfileKey: string;
      checkMonths: string;
      checkCount: string;
      fields: string;
      fieldsHint: string;
      addField: string;
      fieldPlaceholder: string;
      blankForm: string;
      blankFile: string;
      askTitle: string;
      askHint: string;
      addRequirement: string;
      document: string;
      stage: string;
      count: string;
      when: string;
      always: string;
      onlyWhenAll: string;
      onlyWhenAny: string;
      condKey: string;
      condValue: string;
      valueKind: string;
      condOps: Record<"eq" | "neq" | "gt" | "truthy", string>;
      valueText: string;
      valueNumber: string;
      valueYes: string;
      valueNo: string;
      addCondition: string;
      nestedCondition: string;
      collectionWave: string;
      each: string;
      eachOnce: string;
      eachBorrower: string;
      eachAccount: string;
      yearField: string;
      yearNone: string;
      monthsField: string;
      countFromField: string;
      countFixed: string;
      countLoans: string;
      taxYear: string;
      accountantYear: string;
      alwaysOpened: string;
      fromFile: string;
      engineTitle: string;
      jsonTitle: string;
      jsonHint: string;
      jsonApply: string;
      jsonDiscard: string;
      jsonStale: string;
      jsonInvalid: string;
      reset: string;
      resetConfirm: string;
      resetYes: string;
      cancel: string;
      newStage: string;
      newStageEn: string;
      newWave: string;
      newWaveEn: string;
      newDocument: string;
      newDocumentEn: string;
      checksCount: string;
      inUse: string;
      issuesTitle: string;
      nameHeRequired: string;
      nameEnRequired: string;
      idRequired: string;
      idTaken: string;
      fieldRequired: string;
      checkUnknown: string;
      docMissing: string;
      stageMissing: string;
      countInvalid: string;
      condKeyRequired: string;
      condValueRequired: string;
      monthsInvalid: string;
      stagesRequired: string;
      collectionRequired: string;
      blankFileRequired: string;
      removeField: string;
      openDocument: string;
    };
    test: string;
    testOk: string;
    saved: string;
    failed: string;
    missing: string;
    uploaded: string;
    releaseNext: string;
    nextStageReleased: string;
    releaseFailed: string;
    openFile: string;
    closeFile: string;
    returnFiles: string;
    returnFilesHint: string;
    returnNote: string;
    returnNotePlaceholder: string;
    returnNeedOne: string;
    returnSend: string;
    markInvalid: string;
    saveMark: string;
    cancelMark: string;
    sendToFix: string;
    previousFile: string;
    nextFile: string;
    reason: string;
    remote: string;
    attach: string;
    dropFile: string;
    reasons: Record<string, string>;
  };
  /** Client campaigns add-on: templates tab (PR 1) and admin settings. */
  campaigns: {
    title: string;
    blurb: string;
    termsTitle: string;
    termsBody: string[];
    termsAccept: string;
    termsAccepting: string;
    whatsappFrom: string;
    noWhatsApp: string;
    templatesTitle: string;
    statusHeading: string;
    templatesEmpty: string;
    newTemplate: string;
    fieldTitle: string;
    fieldTitleHint: string;
    categoryNames: Record<"MARKETING", string>;
    fieldLanguage: string;
    languageNames: Record<"he" | "en", string>;
    fieldBody: string;
    fieldBodyHint: string;
    addVariable: string;
    exampleFor: string;
    lockedNote: string;
    preview: string;
    submit: string;
    submitting: string;
    confirmTitle: string;
    confirmBody: string;
    confirmPayment: string;
    confirmPaymentLink: string;
    confirmPaymentAccount: string;
    confirm: string;
    cancel: string;
    submitted: string;
    refresh: string;
    close: string;
    resend: string;
    resending: string;
    deleteTemplate: string;
    deleteConfirm: string;
    deleted: string;
    submittedBy: string;
    status: Record<"DRAFT" | "PENDING" | "APPROVED" | "REJECTED" | "IN_APPEAL" | "PAUSED" | "DISABLED" | "PENDING_DELETION" | "FAILED", string>;
    issues: Record<
      | "title_required"
      | "title_too_long"
      | "body_required"
      | "body_too_long"
      | "variables_not_sequential"
      | "example_missing"
      | "variable_at_start"
      | "variable_at_end"
      | "prefix_in_body"
      | "document_list_required",
      string
    >;
    errors: Record<"not_enabled" | "terms_required" | "no_whatsapp" | "provider_unavailable" | "submit_failed" | "not_failed" | "in_use" | "not_found" | "failed", string>;
    run: {
      tabs: { campaigns: string; templates: string };
      listTitle: string;
      listEmpty: string;
      newCampaign: string;
      back: string;
      cols: { name: string; template: string; status: string; when: string; nextRun: string; sent: string; skipped: string; failed: string; edit: string };
      statuses: Record<"draft" | "scheduled" | "sending" | "paused" | "done" | "canceled", string>;
      pauseReasons: Record<"owner" | "batch_done" | "template_not_approved" | "addon_off" | "no_whatsapp" | "no_declaration" | "audience_too_large", string>;
      waitReasons: Record<"quiet_hours" | "daily_ceiling" | "waiting_for_clients" | "waiting_follow_up", string>;
      skipReasons: Record<
        | "no_phone"
        | "invalid_phone"
        | "suppressed"
        | "not_allowlisted"
        | "frequency_cap"
        | "open_conversation"
        | "active_case"
        | "lost_lead"
        | "archived_client"
        | "missing_param"
        | "removed_client"
        | "canceled",
        string
      >;
      sendStatuses: Record<"queued" | "sending" | "sent" | "failed" | "skipped" | "unknown", string>;
      /**
       * WhatsApp / Zernio delivery error codes → short title + tooltip.
       * See https://zernio.com/whatsapp/errors
       */
      waErrors: {
        unknown: string;
        codes: Record<
          | "10"
          | "190"
          | "500"
          | "131021"
          | "131026"
          | "131030"
          | "131031"
          | "131047"
          | "131048"
          | "131049"
          | "131051"
          | "131052"
          | "131053"
          | "132000"
          | "132001"
          | "132007"
          | "132015"
          | "132016"
          | "receiver_incapable",
          { title: string; tip: string }
        >;
      };
      /** Labels for campaign replies. The owner's own labels are stored on the campaign. */
      outcomes: Record<"not_relevant" | "details_received" | "postponed" | "unclear", string>;
      /** Starting text the model reads. The owner can edit it. */
      outcomeDescriptions: Record<"not_relevant" | "details_received" | "postponed", string>;
      form: {
        crumbNew: string;
        crumbEdit: string;
        introDraft: string;
        introLive: string;
        messageTitle: string;
        messageHint: string;
        namePlaceholder: string;
        categories: Record<"MARKETING" | "UTILITY", string>;
        variables: { none: string; one: string; /** "{n}" */ many: string };
        templateView: string;
        templateApproved: string;
        templateFoot: string;
        valueFor: string;
        /** "{name}" */
        previewMissing: string;
        valuesTitle: string;
        valuesHint: string;
        /** "{n}" */
        variableN: string;
        sourceFields: string;
        personFields: string;
        otherValues: string;
        /** "{label}" "{n}" "{total}" */
        fieldOption: string;
        /** "{n}" "{total}" */
        peopleMissing: string;
        onlyName: string;
        matchFields: string;
        fieldsNeedSource: string;
        mappedGone: string;
        valueMissing: string;
        followChoices: { title: string; detail: string }[];
        reminderNames: string[];
        reminderMessage: string;
        followNote: { none: string; /** "{wait}" */ task: string; /** "{wait}", with no reminder. */ taskOnly: string; stop: string };
        repliesHint: string;
        /** "{name}" "{n}" */
        sourceOption: string;
        /** "{when}" */
        sourceUpdated: string;
        sourceSyncs: string;
        sourceFile: string;
        /** "{n}" */
        audienceUpTo: string;
        expand: string;
        windowInvalid: string;
        windowNone: string;
        previewEyebrow: string;
        previewSearch: string;
        previewSample: string;
        previewNobody: string;
        previewNoMatch: string;
        previewFirst: string;
        /** "{wait}" */
        previewAfter: string;
        previewTask: string;
        ready: { title: string; name: string; template: string; source: string; values: string; window: string; recipients: string; reminders: string; note: string };
        scheduleSend: string;
        saveChanges: string;
        name: string;
        template: string;
        followUp: string;
        followUpHint: string;
        reminderRemove: string;
        reminderTemplateGone: string;
        reminderAfterOpener: string;
        reminderAfterPrevious: string;
        followUpTask: string;
        followUpTaskAfter: string;
        followUpTaskAfterOpener: string;
        replies: string;
        agentReplies: string;
        agentRepliesOff: string;
        classify: string;
        classifyHint: string;
        outcomeLabel: string;
        outcomeDescription: string;
        /** "{stage}" */
        outcomeStage: string;
        outcomeAdd: string;
        sendGap: string;
        noApproved: string;
        audience: string;
        audienceClients: string;
        audienceLeads: string;
        /** "{n}" */
        leadsPicked: string;
        noClientSource: string;
        source: string;
        /** Only on campaigns saved before a source had to be chosen. */
        sourceAll: string;
        sourceChoose: string;
        sourceHint: string;
        paramSources: Record<"first_name" | "full_name" | "borrower_first_name" | "business_name" | "text" | "mapped", string>;
        paramValue: string;
        paramFallback: string;
        previewTitle: string;
        advanced: string;
        schedule: string;
        scheduleHint: string;
        hours: string;
        hoursHint: string;
        weekdays: Record<"sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat", string>;
        dayClosed: string;
        from: string;
        until: string;
        close: string;
        more: string;
        saveDraft: string;
        save: string;
        saving: string;
        saved: string;
        needsReconfirm: string;
      };
      confirm: {
        title: string;
        check: string;
        checking: string;
        /** "{n}" */
        recipients: string;
        /** "{n}" of "{total}" */
        recipientsOf: string;
        skippedTitle: string;
        sample: string;
        sampleWillGet: string;
        sampleSkipped: string;
        /** "${usd}" */
        cost: string;
        costHint: string;
        preview: string;
        allowAdd: string;
        allowTitle: string;
        allowHint: string;
        allowAction: string;
        allowEmpty: string;
        rulesNote: string;
        confirm: string;
        confirming: string;
        /** "{when}" */
        scheduled: string;
      };
      /** Owner responsibility declaration. Versioned in DECLARATION_VERSION; change both together. */
      declaration: string;
      actions: {
        cancelSure: string;
        pause: string;
        resume: string;
        cancel: string;
        cancelConfirm: string;
        runNow: string;
        running: string;
      };
      detail: {
        crumb: string;
        /** "{when}" */
        updated: string;
        path: { title: string; hint: string; who: string; first: string; noAnswer: string };
        /** "{n}" */
        people: string;
        /** "{wait}" */
        after: string;
        /** "{n}" */
        answered: string;
        recentHint: string;
        search: string;
        searchPlaceholder: string;
        all: string;
        /** "{n}" "{total}" */
        showing: string;
        showMore: string;
        messageSent: string;
        /** "{name}" */
        sampleFor: string;
        agentOn: string;
        agentOff: string;
        /** "{labels}" */
        sortedInto: string;
        metrics: string;
        recent: string;
        noSends: string;
        declaredBy: string;
        /** "{n}" */
        batchOf: string;
        nextRunNone: string;
        source: string;
        /** "{sent}" "{total}" */
        sentOf: string;
        filterStatus: string;
        progress: Record<"reminder_1" | "reminder_2" | "answered", string>;
        /** "{n}" */
        afterReminder: string;
        answers: string;
        unclassified: string;
        changeLabel: string;
        classifyOne: string;
        classifyAgain: string;
        classifying: string;
        classifyDone: string;
        classifyQueued: string;
        manual: string;
        manualNewer: string;
        /** "{text}" "{when}" */
        suggestedStep: string;
        cols: { n: string; name: string; phone: string; status: string; when: string };
        noMatches: string;
        /** Short button next to not_allowlisted skips. */
        allowAdd: string;
        lastRun: string;
        lastRunHint: string;
        /** "{sec}" */
        lastRunValue: string;
        sendTook: string;
        sendTookHint: string;
        avgRow: string;
        /** "{ms}" */
        avgRowValue: string;
        avgRowNone: string;
      };
      errors: Record<
        | "not_enabled"
        | "terms_required"
        | "invalid"
        | "template_not_found"
        | "template_not_approved"
        | "params_mismatch"
        | "unknown_field"
        | "not_found"
        | "not_draft"
        | "declaration_required"
        | "no_recipients"
        | "bad_transition"
        | "bad_audience"
        | "audience_too_large"
        | "busy"
        | "too_soon"
        | "not_runnable"
        | "failed",
        string
      >;
    };
    admin: {
      title: string;
      /** Back from a tenant's settings to the campaigns index. */
      back: string;
      /** Back from the campaigns index to /admin. */
      backAdmin: string;
      indexTitle: string;
      indexBlurb: string;
      indexEmpty: string;
      colTenant: string;
      colAddon: string;
      colCampaigns: string;
      addonOn: string;
      addonOff: string;
      open: string;
      enabled: string;
      enabledHint: string;
      adPrefix: string;
      adPrefixHint: string;
      adPrefixNote: string;
      adPrefixNoteHint: string;
      adPrefixOffBy: string;
      ceiling: string;
      ceilingHint: string;
      maxSends: string;
      maxSendsHint: string;
      sendGap: string;
      sendGapHint: string;
      lastRun: string;
      lastRunNone: string;
      /** "{sec}" */
      lastRunValue: string;
      sendTook: string;
      avgRow: string;
      /** "{ms}" */
      avgRowValue: string;
      avgRowNone: string;
      whatsapp: string;
      noWhatsApp: string;
      terms: string;
      termsNone: string;
      save: string;
      saving: string;
      saved: string;
      errors: Record<"prefix_note_required" | "ceiling_invalid" | "pace_invalid" | "failed", string>;
    };
  };
};
