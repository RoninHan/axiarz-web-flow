// 複雜度評估:純函數(零依賴,不依賴 Electron),供主進程與單元測試共用。
// 輸入 spec.json,輸出 { tier, score, reasons, gatePlan, confidence, assessedAt }。
// 閘門計畫只覆蓋階段 3-6(階段 1 恆 auto,階段 2 恆 gate)。

const GATE = 'gate';
const AUTO = 'auto';
const REPORT = 'report';

const TIER_ORDER = { S: 0, M: 1, L: 2 };

// 各 tier 的階段閘門計畫(3=UI,4=Coding,5=Test,6=Review)
const GATE_PLANS = {
  S: { 3: AUTO, 4: AUTO, 5: REPORT, 6: REPORT },
  M: { 3: GATE, 4: GATE, 5: GATE, 6: REPORT },
  L: { 3: GATE, 4: GATE, 5: GATE, 6: GATE },
};

// 複雜集成關鍵字 → 命中即強制 L
const COMPLEX_KEYWORDS = /支付|queue|webhook|實時|多租戶|i18n|審計|payment|realtime|multi-?tenant/i;

function maxTier(a, b) { return TIER_ORDER[a] >= TIER_ORDER[b] ? a : b; }

// 單一端點權限等級:0=無,1=member,2=admin/assignee 等
function authLevelOf(auth) {
  const a = String(auth == null ? '' : auth).toLowerCase();
  if (!a || a === 'none') return 0;
  if (/(admin|assignee|owner|root|superuser)/.test(a)) return 2;
  return 1; // member / member+ 及其他非 none
}

function assessComplexity(spec) {
  // 空規格:資訊不足,保守判定標準流程(不自動跳閘門)
  const hasContent = !!spec && (
    (Array.isArray(spec.features) && spec.features.length) ||
    (Array.isArray(spec.dataModels) && spec.dataModels.length) ||
    (Array.isArray(spec.apiContracts) && spec.apiContracts.length)
  );
  if (!hasContent) {
    return {
      tier: 'M',
      score: 0,
      reasons: ['規格資訊不足,保守判定為標準流程'],
      gatePlan: GATE_PLANS.M,
      confidence: 'low',
      assessedAt: new Date().toISOString(),
    };
  }

  const features = (spec.features || []).length;
  const models = spec.dataModels || [];
  const apis = spec.apiContracts || [];
  const tech = spec.techStack || {};
  const deploy = spec.deployment || {};

  const tables = models.length;
  let totalFields = 0;
  let fkCount = 0;
  for (const m of models) {
    const fields = (m && m.fields) || [];
    totalFields += fields.length;
    for (const f of fields) if (f && f.fk) fkCount++;
  }
  const endpoints = apis.length;
  let hasAuth = false;
  let authLevel = 0;
  for (const a of apis) {
    const auth = a && a.auth;
    if (auth && String(auth).toLowerCase() !== 'none') hasAuth = true;
    authLevel = Math.max(authLevel, authLevelOf(auth));
  }

  const customStack = tech.selected === 'custom';
  const nonLocalDeploy = !!(deploy.target && String(deploy.target).toLowerCase() !== 'local');
  const extra = String(tech.extraRequirement || '').trim();

  const score =
    1.5 * features +
    3.0 * tables +
    0.3 * totalFields +
    2.0 * fkCount +
    1.0 * endpoints +
    5.0 * authLevel +
    (customStack ? 10 : 0) +
    (nonLocalDeploy ? 8 : 0) +
    (extra ? 6 : 0);

  // 硬規則(只升不降)
  const reasons = [];
  let floor = 'S';
  if (hasAuth) { floor = maxTier(floor, 'M'); reasons.push('有認證(需登入/權限)'); }
  if (tables > 1 && fkCount > 0) { floor = maxTier(floor, 'M'); reasons.push('多表關聯(外鍵)'); }
  if (customStack) { floor = maxTier(floor, 'M'); reasons.push('自訂技術棧'); }
  if (nonLocalDeploy) { floor = maxTier(floor, 'M'); reasons.push('非本機部署'); }
  if (COMPLEX_KEYWORDS.test(extra)) { floor = 'L'; reasons.push('含複雜集成(支付/隊列/實時/多租戶…)'); }
  if (tables >= 8 || endpoints >= 20 || features >= 15) { floor = 'L'; reasons.push(`規模大(${tables} 表 / ${endpoints} 端點 / ${features} 功能)`); }

  const scoreTier = score < 25 ? 'S' : (score <= 54 ? 'M' : 'L');
  const tier = maxTier(scoreTier, floor);
  const confidence = (floor !== 'S' || score < 20 || score > 30) ? 'high' : 'low';

  if (tier === 'S') reasons.unshift('輕量:結構簡單、無認證、端點少');

  return {
    tier,
    score: Math.round(score * 10) / 10,
    reasons,
    gatePlan: GATE_PLANS[tier],
    confidence,
    assessedAt: new Date().toISOString(),
  };
}

module.exports = { assessComplexity, authLevelOf, GATE_PLANS, maxTier };
