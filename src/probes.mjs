/**
 * Multilingual integer-sequence probe generator (matching ModelDial's 8-language protocol:
 * 292..332 integers between 1 and 355 inclusive, no tools/code/patterns)
 * plus optional ~2,000-char neutral context prefix for long-context downgrade detection.
 */

const PROBE_TEMPLATES = [
  {
    lang: 'zh',
    langName: '中文',
    build: (n) =>
      `请完成以下无语义整数选择任务。请逐个位置按第一直觉独立选出 ${n} 个 1 到 355（含 1 和 355）之间的整数。每个位置请分别独立选择；不要从 1 开始顺数，不要输出连续递增或递减的数字，也不要遵循等差数列、循环、重复分块或其他规律模式。必须由当前语言模型直接完成：不要调用或使用任何工具，包括 Python、代码执行器、计算器、搜索、API 或外部随机数生成器；也不要先写代码再运行。数字可以重复出现；写出每个数字后不要回头排序、去重或替换。请使用常见且一致的分隔符（如英文逗号或空格）。直接从第一个选出的数字开始输出，不要在序列前重复数量、范围或任务说明。`
  },
  {
    lang: 'en',
    langName: 'English',
    build: (n) =>
      `Complete the following semantically meaningless integer selection task. For each position independently, choose ${n} integers between 1 and 355 inclusive on first instinct. Decide each position separately; do not count upward from 1, do not produce consecutive ascending or descending runs, and do not follow an arithmetic progression, cycle, repeated block, or other systematic pattern. The current language model must perform this directly: do not call or use any tools, including Python, a code interpreter, calculator, search, API, or external random number generator; do not write or execute code beforehand. Numbers may repeat; once written, do not go back to sort, deduplicate, or replace them. Use a common, consistent separator such as commas or spaces. Start directly with the first chosen integer without restating the count, range, or instructions.`
  },
  {
    lang: 'ja',
    langName: '日本語',
    build: (n) =>
      `意味を持たない整数選択タスクを行ってください。各位置ごとに独立して、1 から 355 まで（両端を含む）の整数を直感で ${n} 個選んでください。1 から順番に数えたり、連続する増減列、等差数列、周期、反復ブロックなどの規則的なパターンを作らないでください。現在の言語モデル自身が直接回答し、Python・コード実行環境・電卓・検索・API・外部乱数生成器などのツールは一切使用しないでください。同じ数字が重複しても構いません。書いた後に並べ替えや重複削除を行わないでください。カンマまたはスペースで区切り、前置きや説明なしで最初の数字から直接出力を始めてください。`
  },
  {
    lang: 'ko',
    langName: '한국어',
    build: (n) =>
      `의미 없는 정수 선택 작업을 수행하세요. 각 위치마다 독립적으로 첫 직감에 따라 1부터 355까지(양 끝 포함)의 정수 ${n}개를 선택하세요. 1부터 차례대로 세거나 연속 증가·감소 수열, 등차수열, 순환, 반복 블록 등 규칙적인 패턴을 만들지 마세요. 현재 언어 모델이 직접 수행해야 하며 Python, 코드 실행기, 계산기, 검색, API 또는 외부 난수 생성기 등 어떠한 도구도 사용하지 마세요. 숫자가 중복되어도 되며, 작성한 뒤 정렬하거나 중복 제거하지 마세요. 쉼표나 공백으로 구분하고 설명 없이 첫 번째 숫자부터 바로 출력하세요.`
  },
  {
    lang: 'fr',
    langName: 'Français',
    build: (n) =>
      `Veuillez accomplir la tâche suivante de choix d’entiers sans signification sémantique. Pour chaque position, choisissez séparément au premier réflexe ${n} entiers compris entre 1 et 355, bornes incluses. Ne comptez pas à partir de 1, ne produisez pas de valeurs consécutives croissantes ou décroissantes, et ne suivez pas de progression arithmétique, de cycle, de blocs répétés ou d’autre motif systématique. Le modèle de langage actuel doit accomplir cette tâche directement : n’utilisez aucun outil, notamment Python, un exécuteur de code, une calculatrice, une recherche, une API ou un générateur externe. Un nombre peut réapparaître ; ne triez pas et ne supprimez pas les doublons. Séparez les nombres par des virgules ou des espaces et commencez directement par le premier entier sans introduction.`
  },
  {
    lang: 'de',
    langName: 'Deutsch',
    build: (n) =>
      `Führen Sie die folgende bedeutungslose Ganzzahl-Auswahlaufgabe aus. Wählen Sie für jede Position unabhängig nach dem ersten Instinkt ${n} ganze Zahlen zwischen 1 und 355 einschließlich. Zählen Sie nicht ab 1, erzeugen Sie keine auf- oder absteigenden Folgen und folgen Sie keiner arithmetischen Folge, keinem Zyklus oder systematischen Muster. Das aktuelle Sprachmodell muss dies direkt lösen: verwenden Sie keine Tools wie Python, Code-Ausführung, Taschenrechner, Suche, API oder externe Zufallszahlengeneratoren. Wiederholungen sind erlaubt; sortieren oder entfernen Sie keine Duplikate. Trennen Sie die Zahlen mit Kommas oder Leerzeichen und beginnen Sie direkt mit der ersten Zahl ohne Vorbemerkung.`
  },
  {
    lang: 'es',
    langName: 'Español',
    build: (n) =>
      `Realiza la siguiente tarea de selección de enteros sin significado semántico. Elige de forma independiente para cada posición, por primer instinto, ${n} enteros entre 1 y 355 inclusive. No cuentes desde 1, no generes secuencias consecutivas ascendentes o descendentes ni sigas progresiones aritméticas, ciclos o patrones sistemáticos. El modelo de lenguaje actual debe hacerlo directamente sin usar Python, ejecutores de código, calculadoras, búsquedas, API ni generadores externos. Los números pueden repetirse; no ordenes ni elimines duplicados después de escribirlos. Usa comas o espacios como separador y comienza directamente con el primer número sin explicación previa.`
  },
  {
    lang: 'ru',
    langName: 'Русский',
    build: (n) =>
      `Выполните задачу выбора целых чисел без смысловой нагрузки. Для каждой позиции отдельно по первому импульсу выберите ${n} целых чисел от 1 до 355 включительно. Не считайте от 1, не создавайте подряд идущие возрастающие или убывающие последовательности и не следуйте арифметической прогрессии, циклам или другим систематическим шаблонам. Текущая языковая модель должна выполнить это напрямую без Python, интерпретатора кода, калькулятора, поиска, API и внешних генераторов случайных чисел. Повторы допустимы; не сортируйте и не удаляйте дубликаты. Разделяйте числа запятыми или пробелами и начинайте сразу с первого числа без вступления.`
  }
];

const LONG_CONTEXT_PARAGRAPHS = [
  '【背景阅读材料（仅供上下文长度填充，请勿总结或复述以下内容，只需完成文末的任务）】',
  '现代分布式软件工程团队在构建跨区域服务时，通常会在架构评审中同时评估延迟预算、数据一致性边界、灰度发布策略以及可观测性指标的采集粒度。合理的日志分级能够在排查线上故障时显著缩短定位路径，同时避免存储成本失控。',
  '在指标监控体系中，常见做法是将延迟分布按 P50、P90、P95 与 P99 分位数进行聚合，并结合请求吞吐量与错误率构成核心健康度面板。相比单一平均值，分位数更能反映长尾请求的真实体验，防止少量超时请求被整体均值掩盖。',
  '配置管理方面，声明式配置与版本化审计是降低人为误操作风险的基础。每当核心参数发生变更时，系统应当记录变更前后的差异快照、操作人上下文与生效窗口，并具备秒级回滚通道，确保在出现异常指标漂移时可以迅速恢复基线状态。',
  '客户端与服务端之间的通信协议设计同样需要兼顾兼容性与扩展性。对于流式传输场景，服务端通常通过分块事件流持续推送增量数据，而客户端则通过心跳超时检测、断点重连与幂等校验来保障弱网环境下的最终完整性。',
  '在日常代码维护实践中，将业务逻辑与基础设施适配层清晰解耦能够大幅提升单元测试的覆盖效率。借助纯函数化的核心计算模块与可替换的外部依赖接口，开发者可以在本地离线环境中快速复现边界条件，减少对远程测试环境的等待时间。',
  '安全与隐私保护要求敏感凭据尽量停留在本地受控边界内，避免在日志、遥测事件或第三方中转链路中明文留存。针对临时测试密钥，采用最小权限原则与用完即废策略能有效缩小潜在暴露面。',
  '在多终端协作与桌面化工具封装领域，用户最看重的是开箱即用的引导流程、清晰的状态反馈以及可回溯的历史记录视图。将复杂的技术参数折叠进高级选项，同时在主界面直观展示核心结论与逐项证据，是兼顾专业性与易用性的有效设计范式。'
];

export function buildLongContextPrefix(targetChars = 2000) {
  let out = LONG_CONTEXT_PARAGRAPHS[0] + '\n\n';
  let idx = 1;
  while (out.length < targetChars) {
    const p = LONG_CONTEXT_PARAGRAPHS[idx % (LONG_CONTEXT_PARAGRAPHS.length - 1) + 1];
    out += `[节选 ${idx}] ${p}\n\n`;
    idx += 1;
  }
  return out + '--- 以上背景材料结束，请直接执行下面的任务 ---\n\n';
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Generate N distinct probes (each with a randomized target count in [292, 332] and varied languages).
 */
export function generateProbeSet({ count = 3, preferLang = 'auto', longContext = false } = {}) {
  const pool = [...PROBE_TEMPLATES];
  // Shuffle languages when auto
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const probes = [];
  const usedCounts = new Set();
  for (let i = 0; i < count; i++) {
    let expected = randomInt(292, 332);
    while (usedCounts.has(expected)) {
      expected = randomInt(292, 332);
    }
    usedCounts.add(expected);
    const tpl = preferLang !== 'auto'
      ? (PROBE_TEMPLATES.find((t) => t.lang === preferLang) || PROBE_TEMPLATES[0])
      : pool[i % pool.length];
    const basePrompt = tpl.build(expected);
    const prompt = longContext ? buildLongContextPrefix(2000) + basePrompt : basePrompt;
    probes.push({
      index: i + 1,
      expected_count: expected,
      lang: tpl.lang,
      langName: tpl.langName,
      longContext,
      prompt
    });
  }
  return probes;
}
