// A read-only second look at a submitted question. No generated or approximate
// result from here is a dictionary record or an instruction to save a card.
const UNSAFE = /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]|javascript\s*:|:\/\//iu;
const HAN = /\p{Script=Han}/u;
const WRAPPED = /^(?:"(.+)"|'(.+)'|「(.+)」|『(.+)』|《(.+)》)$/u;
const unwrap = value => value.match(WRAPPED)?.slice(1).find(Boolean)?.trim() || value;
const key = value => value.toLowerCase().replace(/[.!?。！？]+$/u, "").trim();

// Require a complete frame. In particular, never take a familiar substring
// from a longer description, drop negatives, or split two words being compared.
const questions = [
  /^(?:中文里?的\s*)?(.+?)\s*(?:用|的)?(?:英文|英语)该?(?:怎么|如何|咋)(?:说|表达|讲|写|翻译)$/u,
  /^(.+?)\s*的(?:英文|英语)(?:是什么)?$/u,
  /^(?:怎么|如何)用(?:英语|英文)(?:表达|说|翻译)\s*[:：]?\s*(.+)$/u,
  /^用?(?:英文|英语|中文)(?:怎么|如何)(?:说|表达|翻译)\s*[:：]?\s*(.+)$/u,
  /^(?:(?:中|英)文里?的\s*)?(.+?)\s*(?:这个词|这个短语|这个单词)?(?:在这里|在这句话里)?(?:的中文|用中文|中文)?(?:是?(?:什么|啥)意思|怎么翻译|怎么理解|的意思(?:是什么)?|意思是什么)$/u,
  /^(.+?)\s*(?:的中文(?:意思)?(?:是什么)?|用中文怎么说)$/u,
  /^(?:解释一下|解释下|解释(?=[\s:"'「『\p{Script=Latin}])|翻译一下|翻译下|查一下|查下|什么是)\s*:?\s*(.+)$/u,
  /^(?:what (?:does|do)|what's) (.+?) mean(?: in (?:chinese|english))?$/iu,
  /^(?:what is|what's) the meaning of (.+)$/iu,
  /^(?:how (?:(?:do|can) (?:i|you)|to) say|translate) (.+?) (?:in|into) (?:english|chinese)$/iu,
  /^(?:define|explain|translate) (.+)$/iu
];

function subject(text) {
  const prompt = text.replace(/^(?:请问(?:一下)?|我?想问一?下|我想知道|你知道|(?:能不能|能|可以|请)?帮我|(?:能不能|能|可以|请)(?=解释|翻译|查)|(?:could|can) you (?:please )?|please )[,，\s]*/iu, "")
    .replace(/^(?:解释|查|翻译)一?下\s*:?\s*(?=.+(?:什么|啥)意思)/u, "")
    .replace(/^(?:这个|那个)(?:英文)?(?:单词|词|短语|句子)?\s*(?=["'「『\p{Script=Latin}])/u, "")
    .replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, "$1")
    .replace(/(?:呢|啊|呀|嘛|吗)$/u, "");
  for (const pattern of questions) {
    const match = prompt.match(pattern);
    if (match) return unwrap(match[1].trim());
  }
  return unwrap(text) !== text ? unwrap(text) : "";
}

function suitableQuery(value) {
  if (!value || /\b(?:vs|versus|or)\b|和.+(?:区别|差别)|有何区别|有什么区别/iu.test(value)) return false;
  if (HAN.test(value)) return [...value].length <= 50 && /^[\p{Script=Han}\s]+$/u.test(value);
  return value.length <= 80 && value.split(" ").length <= 8 && /\p{Script=Latin}/u.test(value)
    && /^[\p{Script=Latin}\p{M}\d .+'/-]+$/u.test(value);
}

// Original learning notes. English and Chinese aliases denote the entire
// expression, not the presence of a word anywhere in the sentence.
const notes = new Map();
function note(term, aliases, meaning, exampleEn, exampleZh, { contextOnly = false } = {}) {
  const hint = { term, meaning, exampleEn, exampleZh };
  for (const alias of contextOnly ? aliases : [term, ...aliases]) {
    const id = key(alias);
    if (!notes.has(id)) notes.set(id, []);
    notes.get(id).push(hint);
  }
}

note("rizz", ["撩人的魅力", "很会撩", "会撩人的魅力"],
  "俚语。指吸引心仪对象的魅力或搭讪本事。",
  "It wasn't the suit. It was his quiet rizz.", "打动人的是他那种不张扬的魅力，跟西装没关系。");
note("ghosting", ["突然断联", "突然消失不回消息", "突然不回消息", "被人突然断联"],
  "在交往中毫无解释地断掉联系。也可用动词 ghost someone。",
  "After three dates, he started ghosting me.", "约会三次后，他就突然不再回我消息了。");
note("gaslighting", ["煤气灯效应", "煤气灯操纵", "煤气灯式操控"],
  "反复否认或歪曲事实，让对方怀疑自己的记忆和判断。普通的意见不合不能直接叫 gaslighting。",
  "She kept hiding my keys and telling me I was forgetful. That was gaslighting.",
  "她总把我的钥匙藏起来，又说我健忘。这就是在操纵我，让我怀疑自己。");
note("situationship", ["暧昧关系", "没确定关系", "像情侣但没确定关系"],
  "口语。两人有亲密交往，却没说清彼此算什么关系。",
  "Our situationship lasted all summer.", "我们暧昧了整整一个夏天。");
note("doomscrolling", ["不停刷负面新闻", "一直刷坏消息", "忍不住一直刷负面消息"],
  "越看坏消息越焦虑，却又停不下手继续刷。",
  "I caught myself doomscrolling at two in the morning.", "凌晨两点，我才意识到自己还在不停地刷负面新闻。");
note("FOMO", ["fear of missing out", "错失恐惧", "怕错过精彩的事"],
  "fear of missing out 的缩写。担心别人正在体验什么精彩的事，自己却错过了。",
  "I only bought a ticket because of FOMO.", "我买票纯粹是怕错过这次热闹。");
note("petrichor", ["雨后泥土的气味", "雨后的泥土味", "雨后泥土的清香", "下雨后泥土的味道"],
  "雨刚落在干燥地面上时散发的泥土气息。",
  "The first drops of rain brought a whiff of petrichor.", "雨点刚落下，就飘来一阵泥土的清香。");
note("sonder", ["意识到每个陌生人都有自己的生活"],
  "较新的造词。忽然意识到，眼前的每个陌生人也有和自己一样丰富复杂的人生。",
  "I felt a moment of sonder as the last train pulled away.", "末班车驶离时，我忽然意识到车上的人也各有各的人生。");
note("serendipity", ["意外之喜", "无意间发现美好的事物"],
  "无心之中碰到好事或发现有价值的东西，带有幸运的意味。",
  "By sheer serendipity, I found my old teacher's book in a café.", "纯属巧合，我在一家咖啡馆里发现了以前老师写的书。");
note("schadenfreude", ["幸灾乐祸", "看到别人倒霉就高兴"],
  "因为别人遇到不幸而暗自开心。这个词借自德语。",
  "I felt a little schadenfreude when the bully slipped in the mud.", "看到那个总欺负人的家伙滑进泥里，我有点幸灾乐祸。");
note("kick someone when they're down", ["落井下石", "趁别人倒霉再踩一脚", "kick someone when they are down"],
  "在别人已经很难过或处境很糟时，再给对方一击。",
  "He'd just lost his job. Why kick him when he's down?", "他刚丢了工作，何必再落井下石呢？");
note("procrastination", ["拖延症", "总爱拖延", "明知道该做却一直拖着"],
  "拖着不做该做的事。中文口语说的“拖延症”常这样表达。",
  "My desk gets very tidy when procrastination kicks in.", "我一犯拖延症，桌子就会被我收拾得特别整齐。");
note("procrastinator", ["拖延症患者", "爱拖延的人"],
  "习惯把事情一拖再拖的人。动词是 procrastinate。",
  "I'm a procrastinator, so I give myself an earlier deadline.", "我做事爱拖，所以会给自己定一个更早的截止时间。");
note("reluctant", ["不太情愿", "很不情愿", "不太愿意做某事", "不是很愿意做一件事"],
  "有顾虑、不太情愿。常说 be reluctant to do something。",
  "I was reluctant to lend him my bike.", "我不太愿意把自行车借给他。");
note("coach", ["长途汽车", "长途大巴", "长途客车"],
  "在英国英语里指跑长途的客车。去车站问车时也可以说 long-distance bus。",
  "We took the overnight coach to London.", "我们坐夜班长途汽车去了伦敦。", { contextOnly: true });
note("awkward", ["尴尬", "尴尬的场面", "场面很尴尬", "气氛很尴尬"],
  "形容场面、气氛让人不自在，也可以说自己觉得局促。",
  "There was an awkward pause after my joke.", "我讲完笑话，大家尴尬地沉默了一会儿。");
note("embarrassed", ["尴尬", "觉得尴尬", "感到尴尬", "我很尴尬"],
  "形容人因为出糗或受到注意而感到难为情。",
  "I was embarrassed when I waved at the wrong person.", "我认错了人，还跟人家招手，觉得特别尴尬。");
note("break a leg", ["祝演出成功", "祝你演出顺利"],
  "给即将上台表演的人打气，意思是“祝你好运、演出顺利”。",
  "You're on in five minutes. Break a leg!", "五分钟后就轮到你了，祝你演出顺利！");
note("put up with", ["忍受某人", "忍受某事", "put up with someone", "put up with something"],
  "忍受、容忍让人不快的人或事。宾语放在 with 后。",
  "How do you put up with all that noise?", "那么吵，你是怎么忍得了的？");
note("on the fence", ["犹豫不决", "拿不定主意", "还没拿定主意"],
  "还在两个选择之间犹豫，没决定支持哪一边。",
  "I'm still on the fence about moving.", "要不要搬家，我还没拿定主意。");
note("call it a day", ["今天就到这吧", "今天就到这里吧", "今天先收工"],
  "今天的工作或手头的事先做到这里。",
  "Let's finish this page and call it a day.", "写完这页咱们今天就收工吧。");
note("spill the beans", ["说漏嘴", "泄露秘密", "把秘密说出来"],
  "口语。把原本要保密的事说了出来。",
  "Don't spill the beans about the surprise party.", "惊喜派对的事可别说漏嘴。");
note("once in a blue moon", ["很久才有一次", "极少发生", "难得一次"],
  "口语。形容某件事非常少见。",
  "We only eat out once in a blue moon.", "我们难得在外面吃一回饭。");
note("once-in-a-century", ["百年一遇", "百年一遇的"],
  "百年一遇的。放在名词前，形容某事非常罕见。",
  "A once-in-a-century storm flooded the village.", "一场百年一遇的暴风雨淹了村子。");
note("on the tip of my tongue", ["就在嘴边想不起来", "话到嘴边却想不起来", "明明知道却一时想不起来", "it's on the tip of my tongue"],
  "明明知道某个名字或单词，却一时想不起来。",
  "His name is on the tip of my tongue.", "他的名字就在嘴边，我却怎么也想不起来。");
note("get stood up", ["被放鸽子", "被人放鸽子", "i got stood up", "我被放鸽子了"],
  "约好见面后，对方没出现，让你白等。也可以说 someone stood me up。",
  "I waited outside the cinema for an hour before I realised I'd been stood up.", "我在电影院门口等了一小时，才明白自己被放鸽子了。");
note("can't fall asleep", ["睡不着", "我睡不着", "i can't fall asleep", "难以入睡"],
  "想睡却无法入睡。说昨晚的事可以把 can't 换成 couldn't。",
  "I was exhausted, but I couldn't fall asleep last night.", "我明明累坏了，昨晚却怎么也睡不着。");
note("I'm down", ["i am down"],
  "回应邀请时表示“我愿意、算我一个”。单独描述自己的心情时也可能是“我情绪低落”。",
  "Coffee after class? — I'm down!", "下课后去喝咖啡？——好啊，算我一个！");
note("bank", ["river bank", "bank of a river", "riverbank", "河岸"],
  "说到河流时，bank 可以指河岸。",
  "We sat on the bank of the river.", "我们坐在河岸上。", { contextOnly: true });

const followUps = new Map([
  ["bank", "你说的是存钱的银行，还是河岸？可以贴出 bank 所在的原句。"],
  ["charge", "这里的 charge 是收费、充电、指控，还是负责？前后几个词能帮助判断。"],
  ["fine", "fine 是在回答近况，形容东西精细，还是指一笔罚款？"],
  ["i'm down", "这是在回应别人的邀请，还是在描述心情？"],
  ["i am down", "这是在回应别人的邀请，还是在描述心情？"],
  ["尴尬", "你想形容当时的场面，还是自己难为情的感受？"]
]);

const procrastination = /^(?:做事情?|干活|办事)?(?:总是|老是|喜欢|总爱|习惯|经常|爱|总)?(?:把事情?|把工作)?拖到最后(?:一刻|一秒|一天)(?:才做|才开始)?$/u;

function contextualNotes(value) {
  const person = value.match(/^(?:(?:怎么|如何)?(?:形容|描述)(?:一个)?人(.+)|(.+)的人)$/u);
  if (person && procrastination.test(person[1] || person[2])) return notes.get("procrastinator");
  if (/^(?:我)?(?:昨天晚上|昨晚)(?:我)?(?:一直|怎么也)?睡不着(?:觉)?$/u.test(value)) return notes.get("can't fall asleep");
  if (/^(?:i|you|we|they|he|she) (?:put|puts|had to put|has to put|have to put) up with (?:it|me|you|him|her|us|them)$/u.test(value)) return notes.get("put up with");
  if (/^(?:i|you|we|they|he|she) (?:sat|stood|walked) (?:on|along) the bank of (?:a|the) river$/u.test(value)) return notes.get("riverbank");
  return [];
}

export function lookupIntent(input) {
  const empty = { query: "", hints: [], question: "" };
  if (typeof input !== "string" || input.length > 200 || input.isWellFormed?.() === false) return empty;
  const normalized = input.normalize("NFKC").replace(/[‘’‛ʼ]/gu, "'").replace(/[“”]/gu, '"');
  if (UNSAFE.test(normalized)) return empty;
  const text = normalized.replace(/\s+/gu, " ").trim().replace(/[?？!！。]+$/u, "").trim();
  const extracted = subject(text);
  if (extracted && /^(?:it|this|that|he|she|they|you|这|那|它|这个|那个|这句话|这个词|这个单词|这个短语)$/iu.test(extracted)) {
    return { ...empty, question: "想查哪个词或表达？把原词或它所在的句子发来就可以了。" };
  }
  const value = key(extracted || text);
  const matches = notes.get(value) || contextualNotes(value);
  return {
    query: suitableQuery(extracted) ? extracted : "",
    hints: matches.map(hint => ({ ...hint })),
    question: followUps.get(value) || ""
  };
}
