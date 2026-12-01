/**
 * Local demo data for the home dashboard. Run: `npm run db:seed:home`.
 *
 * Seeds מטבחי הזהב (or DEV_TENANT_ID) with non-demo leads so home metrics,
 * needs-you, pipeline, recent chats, upcoming visits, and the plan meter all
 * read from real rows via loadHomeData. Re-running resets seed-home-* leads.
 * Refuses anything but a local database.
 */
import { prisma } from "@/lib/db";
import { safeRefreshLeadState } from "@/lib/crm/refresh";
import { createRequestWithApprovalTask } from "@/lib/requests";
import { ensureDefaultBookingInstance } from "@/lib/capability-instances";

const PREFIX = "seed-home-";
const HOUR = 3_600_000;
const DAY = 86_400_000;

function assertLocalDatabase() {
  const url = process.env.DATABASE_URL ?? "";
  const host = url.split("@")[1]?.split(/[:/]/)[0] ?? "";
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) {
    throw new Error(`seed-home-demo only runs against a local database (DATABASE_URL host is "${host || "missing"}").`);
  }
}

function ago(ms: number, now: Date): Date {
  return new Date(now.getTime() - ms);
}

function ahead(ms: number, now: Date): Date {
  return new Date(now.getTime() + ms);
}

type Spec = {
  key: string;
  name: string;
  phone: string;
  channel: "whatsapp" | "instagram";
  stage: string;
  ageMs: number;
  lastLeadMs: number;
  unread?: boolean;
  kind:
    | "handoff"
    | "approval"
    | "upcoming"
    | "reminder"
    | "talking"
    | "new"
    | "won"
    | "qualified"
    | "cold";
  preview: { lead: string; agent: string };
};

const SPECS: Spec[] = [
  {
    key: "noa",
    name: "נועה לוי",
    phone: "972521001001",
    channel: "whatsapp",
    stage: "talking",
    ageMs: 2 * DAY,
    lastLeadMs: 12 * 60_000,
    unread: true,
    kind: "handoff",
    preview: {
      lead: "אפשר לדבר עם מישהו מהצוות? יש לי כמה שאלות על המשטח",
      agent: "מעביר אותך לנציג שלנו — רגע אחד.",
    },
  },
  {
    key: "daniel",
    name: "דניאל כהן",
    phone: "972521001002",
    channel: "instagram",
    stage: "pending",
    ageMs: 1.5 * DAY,
    lastLeadMs: 40 * 60_000,
    unread: true,
    kind: "approval",
    preview: {
      lead: "מחר ב־10 בבוקר מתאים לי לביקור באולם",
      agent: "רשמתי בקשה לביקור מחר ב־10. מחכים לאישור מהצוות.",
    },
  },
  {
    key: "maya",
    name: "מאיה שחר",
    phone: "972521001003",
    channel: "whatsapp",
    stage: "won",
    ageMs: 4 * DAY,
    lastLeadMs: 5 * HOUR,
    kind: "upcoming",
    preview: {
      lead: "מעולה, נתראה ביום שלישי",
      agent: "הביקור אושר ליום שלישי ב־11:00. נשמח לראותכם באולם.",
    },
  },
  {
    key: "omer",
    name: "עומר בר",
    phone: "972521001004",
    channel: "whatsapp",
    stage: "qualified",
    ageMs: 3 * DAY,
    lastLeadMs: 26 * HOUR,
    kind: "reminder",
    preview: {
      lead: "אשלח תמונות של המטבח הקיים בהמשך",
      agent: "בסדר גמור. כשתהיו מוכנים נמשיך לתאם ביקור.",
    },
  },
  {
    key: "liat",
    name: "ליאת אזולאי",
    phone: "972521001005",
    channel: "whatsapp",
    stage: "talking",
    ageMs: 6 * DAY,
    // Lead last spoke ~30h ago; agent followed ~22h ago → cold is due (20h rule).
    lastLeadMs: 30 * HOUR,
    kind: "cold",
    preview: {
      lead: "תודה, אבדוק עם בן הזוג ואחזור",
      agent: "בכיף. אנחנו כאן כשתרצו להמשיך.",
    },
  },
  {
    key: "ronit",
    name: "רונית שמעוני",
    phone: "972521001006",
    channel: "whatsapp",
    stage: "new",
    ageMs: 3 * HOUR,
    lastLeadMs: 2 * HOUR,
    unread: true,
    kind: "new",
    preview: {
      lead: "היי, כמה עולה תכנון מטבח לדירת 4 חדרים?",
      agent: "היי רונית! נשמח לעזור. אפשר לתאם ביקור באולם כדי לראות דגמים ומחירים.",
    },
  },
  {
    key: "avi",
    name: "אבי גולד",
    phone: "972521001007",
    channel: "whatsapp",
    stage: "won",
    ageMs: 5 * DAY,
    lastLeadMs: 2 * DAY,
    kind: "won",
    preview: {
      lead: "סיימנו את המדידות, תודה רבה",
      agent: "שמחים שהביקור עזר. ניצור קשר עם הצעת מחיר בקרוב.",
    },
  },
  {
    key: "shira",
    name: "שירה מזרחי",
    phone: "972521001008",
    channel: "instagram",
    stage: "talking",
    ageMs: 1 * DAY,
    lastLeadMs: 90 * 60_000,
    kind: "talking",
    preview: {
      lead: "יש לכם מטבחים בגימור עץ אלון?",
      agent: "כן, יש כמה דגמים באולם. רוצה שאשלח תמונות או שנקבע ביקור?",
    },
  },
  {
    key: "yossi",
    name: "יוסי אלון",
    phone: "972521001009",
    channel: "whatsapp",
    stage: "qualified",
    ageMs: 2.2 * DAY,
    lastLeadMs: 6 * HOUR,
    kind: "qualified",
    preview: {
      lead: "אנחנו בשלב שיפוץ, מחפשים מטבח עד 80 אלף",
      agent: "מעולה, יש לנו כמה כיוונים בתקציב הזה. מתי נוח להגיע?",
    },
  },
  {
    key: "tamar",
    name: "תמר דגן",
    phone: "972521001010",
    channel: "whatsapp",
    stage: "new",
    ageMs: 8 * HOUR,
    lastLeadMs: 7 * HOUR,
    kind: "new",
    preview: {
      lead: "ראיתי אתכם באינסטגרם, אפשר לקבל כתובת של האולם?",
      agent: "בוודאי — רחוב הרוגוזין 14, אזור התעשייה חולון. שעות א׳–ה׳ 09:00–19:00.",
    },
  },
];

async function main() {
  assertLocalDatabase();
  const now = new Date();

  const byEnv = process.env.DEV_TENANT_ID
    ? await prisma.tenant.findFirst({ where: { id: process.env.DEV_TENANT_ID }, select: { id: true, name: true } })
    : null;
  const tenant =
    byEnv ??
    (await prisma.tenant.findFirst({
      where: { name: { contains: "מטבחי הזהב" } },
      select: { id: true, name: true },
    }));
  if (!tenant) throw new Error('tenant not found: set DEV_TENANT_ID or seed מטבחי הזהב first');

  const agent = await prisma.agent.findFirst({ where: { tenantId: tenant.id }, select: { id: true, name: true, flowVersion: true } });
  if (!agent) throw new Error(`no agent for tenant ${tenant.id}`);

  const channels = await prisma.channelConnection.findMany({
    where: { tenantId: tenant.id, NOT: { providerAccountId: { startsWith: "demo-" } } },
    select: { id: true, provider: true },
  });
  const wa = channels.find((c) => c.provider === "whatsapp");
  const ig = channels.find((c) => c.provider === "instagram") ?? wa;
  if (!wa) throw new Error("need a non-demo WhatsApp channel on the tenant");

  await ensureDefaultBookingInstance(tenant.id);

  // Reset previous home seed.
  await prisma.lead.deleteMany({ where: { tenantId: tenant.id, externalUserId: { startsWith: PREFIX } } });

  let created = 0;
  for (const spec of SPECS) {
    const channelId = spec.channel === "instagram" && ig ? ig.id : wa.id;
    const createdAt = ago(spec.ageMs, now);
    const lastLeadAt = ago(spec.lastLeadMs, now);
    // Cold: agent spoke after the lead and then silence. Otherwise agent replies just after the lead.
    const lastOutAt =
      spec.kind === "cold" ? ago(22 * HOUR, now) : ago(Math.max(0, spec.lastLeadMs - 15 * 60_000), now);
    const externalUserId = `${PREFIX}${spec.key}-${spec.phone}`;

    const lead = await prisma.lead.create({
      data: {
        tenantId: tenant.id,
        channelId,
        externalUserId,
        displayName: spec.name,
        pipelineStage: spec.stage,
        pipelineStageSource: "manual",
        pipelineStageReason: "home-seed",
        pipelineStageChangedAt: createdAt,
        adminUnread: Boolean(spec.unread),
        fields: { phone: spec.phone, name: spec.name, intent: "visit" },
        lastLeadMessageAt: lastLeadAt,
        lastOutboundAt: lastOutAt,
        createdAt,
        ...(spec.kind === "reminder"
          ? {
              attentionReason: "reminder",
              attentionAt: ago(HOUR, now),
              nextStepText: "לחזור עם תמונות המטבח",
              nextStepAt: ago(HOUR, now),
            }
          : {}),
      },
    });

    const waiting = spec.kind === "handoff" || spec.kind === "approval";
    const conversation = await prisma.conversation.create({
      data: {
        tenantId: tenant.id,
        leadId: lead.id,
        channelId,
        agentId: agent.id,
        status: waiting ? "waiting_human" : "open",
        flowState: waiting ? "waiting_human" : "talk",
        flowVersion: agent.flowVersion,
        summary: spec.preview.lead,
        createdAt,
      },
    });

    // A short thread plus a few older agent replies so week metrics fill.
    const thread = [
      { role: "lead", text: "היי", at: ago(spec.ageMs - HOUR, now) },
      {
        role: "agent",
        text: `היי ${spec.name.split(" ")[0]}! כאן ${agent.name} ממטבחי הזהב. במה אפשר לעזור?`,
        at: ago(spec.ageMs - HOUR + 2 * 60_000, now),
      },
      { role: "lead", text: spec.preview.lead, at: lastLeadAt },
      { role: "agent", text: spec.preview.agent, at: lastOutAt },
    ];
    // Extra agent replies inside the last 7 days for the replies metric.
    for (let i = 0; i < 3; i++) {
      thread.push({
        role: "agent",
        text: `עדכון קצר ${i + 1}: אנחנו כאן אם תרצו לתאם ביקור באולם.`,
        at: ago((i + 1) * 9 * HOUR, now),
      });
    }
    await prisma.message.createMany({
      data: thread.map((m, idx) => ({
        tenantId: tenant.id,
        conversationId: conversation.id,
        role: m.role,
        text: m.text,
        providerMessageId: `${PREFIX}${spec.key}-m${idx}`,
        createdAt: m.at,
      })),
    });

    if (spec.kind === "handoff") {
      await prisma.hitlTask.create({
        data: {
          tenantId: tenant.id,
          conversationId: conversation.id,
          leadId: lead.id,
          type: "more_info",
          reason: "asked_for_person",
          status: "open",
          payload: { summary: spec.preview.lead },
          createdAt: lastLeadAt,
        },
      });
    }

    if (spec.kind === "approval") {
      await createRequestWithApprovalTask({
        tenantId: tenant.id,
        leadId: lead.id,
        conversationId: conversation.id,
        capabilityId: "booking",
        kind: "visit",
        startAt: ahead(22 * HOUR, now),
        timeText: "מחר ב־10:00",
        contactName: spec.name,
        contactPhone: spec.phone,
        data: { need: "ביקור באולם התצוגה" },
      });
      await prisma.lead.update({ where: { id: lead.id }, data: { attentionReason: "approval", attentionAt: lastLeadAt } });
    }

    if (spec.kind === "upcoming") {
      const startAt = ahead(2 * DAY + 3 * HOUR, now);
      await prisma.request.create({
        data: {
          tenantId: tenant.id,
          leadId: lead.id,
          conversationId: conversation.id,
          capabilityId: "booking",
          kind: "visit",
          status: "approved",
          startAt,
          timeText: "יום שלישי ב־11:00",
          contactName: spec.name,
          contactPhone: spec.phone,
          data: { need: "בחירת דגם ומשטח" },
          decidedBy: "seed",
          decidedAt: ago(DAY, now),
        },
      });
      await prisma.leadStageEvent.create({
        data: {
          tenantId: tenant.id,
          leadId: lead.id,
          from: "pending",
          to: "won",
          source: "manual",
          reason: "home-seed-approved",
          createdAt: ago(DAY, now),
        },
      });
    }

    if (spec.kind === "won") {
      await prisma.leadStageEvent.create({
        data: {
          tenantId: tenant.id,
          leadId: lead.id,
          from: "pending",
          to: "won",
          source: "manual",
          reason: "home-seed-won",
          createdAt: ago(2 * DAY, now),
        },
      });
      await prisma.request.create({
        data: {
          tenantId: tenant.id,
          leadId: lead.id,
          conversationId: conversation.id,
          capabilityId: "booking",
          kind: "visit",
          status: "approved",
          startAt: ago(2 * DAY, now),
          timeText: "לפני יומיים ב־16:00",
          contactName: spec.name,
          contactPhone: spec.phone,
          data: { need: "מדידות" },
          decidedBy: "seed",
          decidedAt: ago(3 * DAY, now),
        },
      });
    }

    await safeRefreshLeadState(tenant.id, lead.id, { now });
    created += 1;
  }

  const [needs, messages, weekLeads] = await Promise.all([
    prisma.lead.count({
      where: {
        tenantId: tenant.id,
        externalUserId: { startsWith: PREFIX },
        OR: [
          { hitlTasks: { some: { status: "open" } } },
          { attentionReason: { in: ["reminder", "cold"] } },
        ],
      },
    }),
    prisma.message.count({
      where: { tenantId: tenant.id, conversation: { lead: { externalUserId: { startsWith: PREFIX } } } },
    }),
    prisma.lead.count({
      where: { tenantId: tenant.id, externalUserId: { startsWith: PREFIX }, createdAt: { gte: ago(7 * DAY, now) } },
    }),
  ]);

  console.log(`Seeded home demo for ${tenant.name} (${tenant.id})`);
  console.log(`  leads=${created} messages=${messages} needsish=${needs} weekNew=${weekLeads}`);
  console.log("Open / and you should see stats, attention, pipeline, recent, agent, and upcoming.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
