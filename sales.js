'use strict';

/**
 * ============================================================
 * MLK SALES ENGINE
 * sales.js
 * ============================================================
 *
 * Это отдельный "мозг продаж".
 *
 * Он НЕ знает ничего о:
 *   - Telegram
 *   - Bitrix24
 *   - Telegraf
 *   - отправке сообщений
 *   - кнопках Telegram
 *
 * Он получает сообщение клиента и возвращает:
 *
 * {
 *   text,
 *   actions,
 *   project,
 *   missing,
 *   stage,
 *   intent,
 *   readyForManager,
 *   managerSummary
 * }
 *
 * bot.js позже будет только:
 *
 * const result = await processSalesMessage(clientId, message);
 *
 * и уже сам отправлять result.text / result.actions.
 *
 * ============================================================
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const {
    initStorage,
    loadSalesState,
    saveSalesState,
    saveClientMessages,
    deleteSalesState
} = require('./storage.js');

// ============================================================
// CONFIG
// ============================================================

const ROOT_DIR = __dirname;

const PROMPT_FILE = path.join(ROOT_DIR, 'promt.txt');
const PORTFOLIO_FILE = path.join(ROOT_DIR, 'portfolio.txt');

const DEEPSEEK_API_KEY = (
    process.env.DEEPSEEK_API_KEY || ''
).trim();

const DEEPSEEK_MODEL = (
    process.env.DEEPSEEK_MODEL || 'deepseek-chat'
).trim();

const DEEPSEEK_URL = 'https://api.deepseek.com/v1/chat/completions';

const MAX_HISTORY = 30;


// ============================================================
// LOAD PROMPT / PORTFOLIO
// ============================================================

let SYSTEM_PROMPT = '';
let PORTFOLIO_TEXT = '';

try {
    SYSTEM_PROMPT = fs.readFileSync(
        PROMPT_FILE,
        'utf8'
    ).trim();
} catch (error) {
    console.warn(
        '⚠️ Не удалось загрузить promt.txt:',
        error.message
    );
}

try {
    PORTFOLIO_TEXT = fs.readFileSync(
        PORTFOLIO_FILE,
        'utf8'
    ).trim();
} catch (error) {
    console.warn(
        '⚠️ Не удалось загрузить portfolio.txt:',
        error.message
    );
}


// ============================================================
// CONSTANTS
// ============================================================

const EVENT_TYPES = {
    concerts: {
        value: 'concerts',
        label: 'Концерты & Фестивали (Open air, городские праздники, гастрольные туры, сольные выступления, шоу-программы)'
    },

    conferences: {
        value: 'conferences',
        label: 'Конференции & Презентации & TV-проекты (Бизнес-форумы, презентации продуктов, пресс-конференции, саммиты, конгрессы, семинары, кинофестивали, премии, телевизионные программы)'
    },

    corporate: {
        value: 'corporate',
        label: 'Корпоративы & Торжества (Юбилеи, тимбилдинги, свадьбы, выездные мероприятия, награждения, открытия магазинов и заведений)'
    },

    exhibitions: {
        value: 'exhibitions',
        label: 'Выставки (Промо-акции, стенды компаний, презентационные зоны, конференц-зоны)'
    },

    sports: {
        value: 'sports',
        label: 'Спортивные мероприятия (Спортивные матчи, турниры, спартакиады, спортивные праздники, марафоны)'
    }
};


const LEVELS = {
    standard: {
        value: 'standard',
        label: 'Стандартный',
        description: 'обычные требования к оборудованию и документации'
    },

    high: {
        value: 'high',
        label: 'Высокие требования',
        description: 'повышенные требования к оборудованию и документации, прямые ТВ-трансляции'
    },

    highest: {
        value: 'highest',
        label: 'Высший уровень',
        description: 'с высшими должностными лицами, масштабные и международные мероприятия'
    }
};


const PERSONNEL = {
    management: {
        value: 'management',
        label: 'Полное управление оборудованием',
        description: 'Полный цикл обслуживания: доставка, монтаж, настройка, работа технических специалистов на оборудовании во время мероприятия (например, управление с пульта), демонтаж и вывоз. На небольшом мероприятии это может быть один специалист; на сложном — звукорежиссёр, художник по свету, видеоинженер и другие техники. Итоговое количество специалистов определяет менеджер проекта.'
    },

    duty_technician: {
        value: 'duty_technician',
        label: 'Дежурный техник',
        description: 'MLK доставляет, монтирует и настраивает оборудование. Во время мероприятия специалист остаётся на площадке, контролирует работу техники и оперативно устраняет неисправности, но не управляет оборудованием и не ведёт программу. Подходит, если постоянное управление не требуется или у заказчика есть свои специалисты для управления.'
    },

    installation_dismantling: {
        value: 'installation_dismantling',
        label: 'Только монтаж/демонтаж',
        description: 'MLK доставляет комплект, профессионально монтирует и настраивает оборудование, затем передаёт его заказчику по акту. Во время мероприятия заказчик самостоятельно управляет техникой. После завершения аренды MLK демонтирует и вывозит комплект.'
    },

    other: {
        value: 'other',
        label: 'Другое',
        description: 'Нестандартный вариант обслуживания, который нужно уточнить с клиентом и передать менеджеру проекта.'
    }
};


const PLACES = {
    outdoor: {
        value: 'outdoor',
        label: 'Улица'
    },

    indoor: {
        value: 'indoor',
        label: 'Помещение'
    },

    covered: {
        value: 'covered',
        label: 'Под навесом'
    }
};


const EQUIPMENT = {
    sound: {
        value: 'sound',
        label: 'Звуковое оборудование'
    },

    led: {
        value: 'led',
        label: 'Светодиодные экраны'
    },

    light: {
        value: 'light',
        label: 'Световое оборудование'
    },

    stage: {
        value: 'stage',
        label: 'Сценические конструкции'
    },

    all: {
        value: 'all',
        label: 'Полный комплекс'
    }
};


const MOUNT = {
    any: {
        value: 'any',
        label: 'Любое по согласованию'
    },

    night: {
        value: 'night',
        label: 'Ночью/рано утром'
    }
};


const DEMOUNT = {
    any: {
        value: 'any',
        label: 'Любое по согласованию'
    },

    deadline: {
        value: 'deadline',
        label: 'До определённого времени'
    },

    after_event: {
        value: 'after_event',
        label: 'Сразу после мероприятия'
    }
};


// ============================================================
// CLIENT STATE STORAGE
// ============================================================
//
// Пока намеренно НЕ пишем ничего в bot.js.
// State живёт здесь.
// Позже можно будет заменить storage на отдельный модуль/БД,
// не меняя остальную архитектуру.
//

const salesStates = new Map();


// ============================================================
// STATE MIGRATION
// ============================================================
// Старые сохранённые состояния не содержат новых полей.

function ensureStateExtras(state) {
    if (!state) return state;
    if (!state.project) state.project = {};
    const p = state.project;
    if (!Array.isArray(p.equipment)) p.equipment = [];
    if (p.multiDay === undefined) p.multiDay = null;
    if (p.readyChoice === undefined) p.readyChoice = null;
    if (p.budget === undefined) p.budget = null;
    if (p.eventName === undefined) p.eventName = null;
    if (!Array.isArray(p.constructionRentalNotes)) p.constructionRentalNotes = []; // legacy compatibility
    if (!Array.isArray(p.additionalPeriods)) p.additionalPeriods = [];
    if (!state.client) state.client = { id: '', name: '', contacts: '', company: '' };
    if (state.client.contacts === undefined) state.client.contacts = '';
    if (state.client.company === undefined) state.client.company = '';
    // Не удаляем совпадающий eventName автоматически: в старых заявках это
    // может быть как дубль компании, так и настоящее название мероприятия.
    // Дублирование скрывается в сводках/контексте, но исходное значение сохраняется.
    if (!state.optional || typeof state.optional !== 'object') {
        state.optional = { asked: null, budget: null, extra: null, contacts: null };
    }
    if (!state.confirmation || typeof state.confirmation !== 'object') {
        state.confirmation = { status: 'none', editBlock: null };
    }
    if (!state.deferredFields) state.deferredFields = {};
    if (!state.confirmationStatus) state.confirmationStatus = {};
    if (typeof state.intakeMode !== 'boolean') state.intakeMode = false;
    if (!Array.isArray(state.pendingDayMessages)) state.pendingDayMessages = [];
    return state;
}


// ============================================================
// LOAD STATE FROM TURSO
// ============================================================

async function hydrateSalesState(
    clientId,
    clientName = ''
) {
    const key = String(clientId || '');

    if (!key) {
        return createSalesState(
            key,
            clientName
        );
    }

    // Если состояние уже загружено в RAM —
    // Turso повторно не трогаем.
    if (salesStates.has(key)) {
        const state = salesStates.get(key);

        if (
            clientName &&
            !state.client.name
        ) {
            state.client.name = clientName;
        }

        return state;
    }

    const savedState =
        await loadSalesState(key);

    if (savedState) {

        salesStates.set(
            key,
            savedState
        );

        const state =
            salesStates.get(key);

        ensureStateExtras(state);
        if (!state.applicationId) state.applicationId = crypto.randomUUID();
        if (!state.applicationCreatedAt) state.applicationCreatedAt = state.updatedAt || new Date().toISOString();
        if (!state.applicationCode) state.applicationCode = buildApplicationCode(state);

        if (
            clientName &&
            !state.client.name
        ) {
            state.client.name =
                clientName;
        }

        return state;
    }

    const state =
        createSalesState(
            key,
            clientName
        );

    salesStates.set(
        key,
        state
    );

    return state;
}


// ============================================================
// SAVE STATE TO TURSO
// ============================================================

async function persistSalesState(
    state
) {
    if (!state) return false;

    refreshApplicationCode(state);

    // Статус выставляем ДО сериализации: именно это значение попадёт в Turso.
    // Если все попытки завершатся ошибкой, ниже он будет заменён на failed в RAM.
    state.persistenceStatus = 'saved';
    state.persistenceError = null;

    // Ограниченные повторы для временных сбоев Turso. Диалог не ждёт
    // бесконечно, но ошибка больше не маскируется как успешное сохранение.
    const maxAttempts = 3;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            await saveSalesState(state);
            lastError = null;
            break;
        } catch (error) {
            lastError = error;
            console.warn(`⚠️ Sales State save attempt ${attempt}/${maxAttempts} failed:`, error.message);
            if (attempt < maxAttempts) {
                await new Promise(resolve => setTimeout(resolve, 250 * attempt));
            }
        }
    }

    if (lastError) {
        state.persistenceStatus = 'failed';
        state.persistenceError = String(lastError.message || lastError).slice(0, 500);
        console.error('❌ Sales State was NOT saved after retries:', state.persistenceError);
        return false;
    }

    // Архив сообщений вторичен: его ошибка не отменяет успешное сохранение заявки.
    try {
        await saveClientMessages(
            state.client.id,
            Array.isArray(state.history) ? state.history : []
        );
    } catch (historyError) {
        console.warn('⚠️ Client message archive save error:', historyError.message);
    }

    return true;
}


// ============================================================
// CREATE STATE
// ============================================================

function createSalesState(clientId, clientName = '') {

    const applicationId = crypto.randomUUID();
    const applicationCreatedAt = new Date().toISOString();

    const state = {
        applicationId,
        applicationCreatedAt,
        applicationCode: '',

        client: {
            id: String(clientId || ''),
            name: clientName || '',
            contacts: '',
            company: ''
        },

        project: {
            eventType: null,
            eventTypeOriginal: null,
            eventLevel: null,

            guestCount: null,

            dateStart: null,
            dateEnd: null,
            readyDate: null,
            readyDateTimeRange: null,

            location: null,

            place: null,
            floor: null,

            lift: null,
            liftDimensions: null,

            equipment: [],

            equipmentDetails: null,

            stageDetails: null,
            stageSurface: null,

            soundDetails: null,
            backline: null,
            soundRider: null,

            lightDetails: null,
            lightFixtures: null,

            ledDetails: null,
            ledContent: null,
            ledSuspension: null,

            additionalServices: null,
            specialConditions: null,

            budget: null,
            eventName: null,
            constructionRentalNotes: [], // legacy compatibility; new periods use additionalPeriods
            additionalPeriods: [],

            multiDay: null,
            readyChoice: null,

            personnel: null,
            personnelDetails: null,

            mount: null,
            mountTime: null,

            demount: null,
            demountTime: null,

            clientRequest: '',
            additionalInfo: ''
        },

        intent: null,

        missing: [],

        // Поля, на которые клиент уже ответил, но значение нельзя надёжно
        // разобрать. Не спрашиваем их повторно в этом диалоге.
        deferredFields: {},

        // Подтверждённость значений: confirmed / tentative / unknown / not_required.
        confirmationStatus: {},

        // Клиент подтвердил наличие звукового райдера, но ещё не прислал его.
        // Отдельно от lastAction: квалификация может продолжаться, а файл — прийти позже.
        pendingSoundRider: false,

        // Необязательные вопросы после обязательной квалификации.
        optional: {
            asked: null,
            budget: null,
            extra: null,
            contacts: null
        },

        // Подтверждение заявки клиентом: none / awaiting / editing / confirmed.
        confirmation: {
            status: 'none',
            editBlock: null
        },

        stage: 'greeting',

        lastAction: null,

        history: [],

        managerNotified: false,

        updatedAt: null
    };

    state.applicationCode = buildApplicationCode(state);
    return state;
}


// ============================================================
// GET STATE
// ============================================================

function getSalesState(clientId, clientName = '') {

    const key = String(clientId || '');

    if (!salesStates.has(key)) {
        salesStates.set(
            key,
            createSalesState(key, clientName)
        );
    }

    const state = salesStates.get(key);

    if (
        clientName &&
        !state.client.name
    ) {
        state.client.name = clientName;
    }

    return state;
}


// ============================================================
// DELETE / RESET
// ============================================================

function resetSalesClient(
    clientId,
    clientName = ''
) {

    const key =
        String(clientId || '');

    const state =
        createSalesState(
            key,
            clientName
        );

    salesStates.set(
        key,
        state
    );

    return state;
}


function deleteSalesClient(clientId) {

    return salesStates.delete(
        String(clientId || '')
    );
}


// ============================================================
// HISTORY
// ============================================================

function addHistory(
    state,
    role,
    content,
    meta = {}
) {

    if (!content) return;

    state.history.push({
        role,
        content: String(content),
        timestamp: new Date().toISOString(),
        ...meta
    });

    if (
        state.history.length >
        MAX_HISTORY
    ) {
        state.history =
            state.history.slice(
                -MAX_HISTORY
            );
    }
}


function getHistory(state) {
    return state.history;
}


// ============================================================
// HELPERS
// ============================================================

function isUnknown(value) {

    return (
        value === 'unknown' ||
        value === 'не знаю' ||
        value === 'неизвестно'
    );
}


function cleanString(value) {

    if (
        value === null ||
        value === undefined
    ) {
        return null;
    }

    const result = String(value).trim();

    return result || null;
}


function parseIsoDateTime(value) {
    const normalized = String(value || '').trim();
    const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{1,2}):(\d{2}))?$/);
    if (!match) return null;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const hour = match[4] === undefined ? 0 : Number(match[4]);
    const minute = match[5] === undefined ? 0 : Number(match[5]);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    const parsed = new Date(year, month - 1, day, hour, minute, 0, 0);
    if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null;
    return parsed;
}

function hasDateAndTime(value) {
    const normalized = String(value || '').trim();
    return /^\d{4}-\d{2}-\d{2}\s+\d{1,2}:\d{2}$/.test(normalized) && Boolean(parseIsoDateTime(normalized));
}

// Дата может быть сохранена отдельно от времени. Это не означает,
// что этап даты/времени уже завершён.
function hasDateOrDateTime(value) {
    return Boolean(parseIsoDateTime(value));
}

function getMinskDateOnly() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Minsk', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return new Date(Number(values.year), Number(values.month) - 1, Number(values.day));
}

// Календарная дата по Минску для определения возвращения клиента на следующий день.
// Сравниваем именно даты, а не интервалы в 24 часа.
function getMinskCalendarDate(value = new Date()) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Minsk', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

function getLastClientMessageAt(state) {
    if (state?.lastClientMessageAt) return state.lastClientMessageAt;
    const lastUserMessage = [...(Array.isArray(state?.history) ? state.history : [])]
        .reverse()
        .find(item => item?.role === 'user' && item?.timestamp);
    return lastUserMessage?.timestamp || null;
}

function buildNextDayPromptResult(state, text) {
    return {
        text,
        actions: [makeButtonsAction('restart_confirm', [
            { text: 'Продолжить', value: 'continue' },
            { text: 'Начать заново', value: 'restart' }
        ])],
        project: state.project,
        missing: calculateMissing(state),
        stage: state.stage,
        intent: 'greeting',
        readyForManager: false,
        confirmationStatus: state.confirmation.status,
        managerSummary: null
    };
}

function normalizeExtractedDate(value, sourceText = '') {
    const normalized = String(value || '').trim();
    const match = normalized.match(/^(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}:\d{2}))?$/);
    if (!match || !parseIsoDateTime(normalized)) return null;
    let datePart = match[1];
    const explicitYear = /\b(?:19|20)\d{2}\b/.test(String(sourceText || ''));
    if (!explicitYear) {
        const today = getMinskDateOnly();
        const candidate = parseIsoDateTime(datePart);
        const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
        if (candidate && candidate < todayStart) {
            const [year, month, day] = datePart.split('-').map(Number);
            let nextYear = year;
            do { nextYear += 1; } while (!parseIsoDateTime(`${nextYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`) || parseIsoDateTime(`${nextYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`) < todayStart);
            datePart = `${nextYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }
    return `${datePart}${match[2] ? ` ${match[2].padStart(5, '0')}` : ''}`;
}

function formatDateForQuestion(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return '';
    const months = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
    return `${Number(match[3])} ${months[Number(match[2]) - 1]}`;
}

function buildApplicationCode(state) {
    const createdValue = state?.applicationCreatedAt || state?.updatedAt || new Date().toISOString();
    const createdDate = new Date(createdValue);
    const safeCreated = Number.isNaN(createdDate.getTime()) ? new Date() : createdDate;
    const dateCode = d => {
        const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Minsk', day: '2-digit', month: '2-digit', year: '2-digit' }).formatToParts(d);
        const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
        return `${values.day}${values.month}${values.year}`;
    };
    const equipment = Array.isArray(state?.project?.equipment) ? state.project.equipment : [];
    let equipmentCode = 'X';
    if (equipment.includes('all') || ['sound', 'led', 'light', 'stage'].every(item => equipment.includes(item))) equipmentCode = 'F';
    else {
        const letters = [];
        if (equipment.includes('led')) letters.push('V');
        if (equipment.includes('sound')) letters.push('A');
        if (equipment.includes('light')) letters.push('L');
        if (equipment.includes('stage')) letters.push('S');
        if (letters.length) equipmentCode = letters.join('');
    }
    const startValue = String(state?.project?.dateStart || '').trim();
    const startMatch = startValue.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const startCode = startMatch ? `${startMatch[3]}${startMatch[2]}${startMatch[1].slice(-2)}` : '000000';
    return `MLK-${dateCode(safeCreated)}-${equipmentCode}/${startCode}`;
}

function refreshApplicationCode(state) {
    if (!state) return;
    if (!state.applicationCreatedAt) state.applicationCreatedAt = state.updatedAt || new Date().toISOString();
    state.applicationCode = buildApplicationCode(state);
}

function parseRussianDateRange(text) {
    const value = String(text || '').toLowerCase().replace(/ё/g, 'е');
    const months = {
        января: 1, январь: 1, январе: 1,
        февраля: 2, февраль: 2, феврале: 2,
        марта: 3, март: 3, марте: 3,
        апреля: 4, апрель: 4, апреле: 4,
        мая: 5, май: 5, мае: 5,
        июня: 6, июнь: 6, июне: 6,
        июля: 7, июль: 7, июле: 7,
        августа: 8, август: 8, августе: 8,
        сентября: 9, сентябрь: 9, сентябре: 9,
        октября: 10, октябрь: 10, октябре: 10,
        ноября: 11, ноябрь: 11, ноябре: 11,
        декабря: 12, декабрь: 12, декабре: 12
    };
    const monthPattern = Object.keys(months).join('|');
    const re = new RegExp('(?:с)\\s*(\\d{1,2})\\s+(' + monthPattern + ')(?:\\s+(\\d{4}))?(?:\\s+(?:с\\s*)?\\d{1,2}(?:[:.]\\d{2})?)?\\s+(?:по|до|—|-)\\s*(\\d{1,2})(?:\\s+(' + monthPattern + '))?(?:\\s+(\\d{4}))?', 'i');
    const m = value.match(re);
    if (!m) return null;
    const startDay = Number(m[1]);
    const startMonth = months[m[2]];
    const endDay = Number(m[4]);
    const endMonth = m[5] ? months[m[5]] : startMonth;
    const now = getMinskDateOnly();
    let startYear = Number(m[3] || m[6] || now.getFullYear());
    let endYear = Number(m[6] || m[3] || startYear);
    if (!m[3] && !m[6]) {
        const startCandidate = new Date(startYear, startMonth - 1, startDay);
        if (startCandidate < new Date(now.getFullYear(), now.getMonth(), now.getDate())) startYear += 1;
        endYear = startYear;
        if (endMonth < startMonth) endYear += 1;
    } else if (!m[6] && endMonth < startMonth) {
        endYear = startYear + 1;
    }
    const iso = (y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return { start: iso(startYear, startMonth, startDay), end: iso(endYear, endMonth, endDay) };
}

function parseRussianDateMentions(text) {
    const value = String(text || '').toLowerCase().replace(/ё/g, 'е');
    const months = {
        января: 1, январь: 1, январе: 1, февраля: 2, февраль: 2, феврале: 2,
        марта: 3, март: 3, марте: 3, апреля: 4, апрель: 4, апреле: 4,
        мая: 5, май: 5, мае: 5, июня: 6, июнь: 6, июне: 6,
        июля: 7, июль: 7, июле: 7, августа: 8, август: 8, августе: 8,
        сентября: 9, сентябрь: 9, сентябре: 9, октября: 10, октябрь: 10, октябре: 10,
        ноября: 11, ноябрь: 11, ноябре: 11, декабря: 12, декабрь: 12, декабре: 12
    };
    const monthPattern = Object.keys(months).join('|');
    const regex = new RegExp('\\b(\\d{1,2})\\s*(' + monthPattern + ')(?:\\s+(\\d{4}))?', 'gi');
    const matches = [...value.matchAll(regex)];
    const today = getMinskDateOnly();
    const parsedMentions = matches.map((match, index) => {
        const day = Number(match[1]);
        const month = months[match[2]];
        let year = Number(match[3] || today.getFullYear());
        const dateCandidate = y => new Date(y, month - 1, day);
        if (!match[3] && dateCandidate(year) < new Date(today.getFullYear(), today.getMonth(), today.getDate())) {
            do { year += 1; } while (dateCandidate(year) < new Date(today.getFullYear(), today.getMonth(), today.getDate()));
        }
        const nextStart = matches[index + 1]?.index ?? value.length;
        let tail = value.slice(match.index + match[0].length, nextStart);
        // Время после упоминания другой роли (готовность/монтаж/демонтаж)
        // нельзя приписывать предыдущей дате. Например, в «монтаж 19 января,
        // готовность к 10:00 20 января» время 10:00 относится к готовности.
        const timeCandidate = tail.match(/(?:\b(?:в|к|до)\s*)?(\d{1,2})[:.]([0-5]\d)\b/);
        const roleBeforeTime = timeCandidate
            ? /(?:готовност\w*|демонтаж\w*|демонтир\w*|разборк\w*|монтаж\w*|монтир\w*|мероприят\w*|корпоратив\w*|конференц\w*|концерт\w*|выставк\w*)/i.test(tail.slice(0, timeCandidate.index))
            : false;
        const time = timeCandidate && !roleBeforeTime ? timeCandidate : null;
        const isoDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const iso = dateCandidate(year);
        if (iso.getFullYear() !== year || iso.getMonth() !== month - 1 || iso.getDate() !== day) return null;
        return { date: `${isoDate}${time ? ` ${String(Number(time[1])).padStart(2, '0')}:${time[2]}` : ''}`, index: match.index };
    }).filter(Boolean);

    const eventRange = parseRussianDateRange(value);
    if (eventRange) {
        for (const mention of parsedMentions) {
            const role = getDateMentionRole(value, mention);
            if (role === 'mount' || role === 'demount' || role === 'ready') {
                mention.date = alignDateYearToAnchor(mention.date, eventRange.start);
            }
        }
    }
    return parsedMentions;
}


// Определяет роль конкретной даты по ближайшему смысловому контексту
// внутри предложения. Используется и для дат мероприятия, и для готовности,
// монтажа и демонтажа, чтобы поздняя дата демонтажа не стала readyDate.
function getDateMentionRole(text, mention) {
    const value = String(text || '').toLowerCase().replace(/ё/g, 'е');
    const eventWords = /(?:мероприят\w*|корпоратив\w*|конференц\w*|концерт\w*|выставк\w*|фестивал\w*|форум\w*|презентац\w*|свадьб\w*|турнир\w*|матч\w*|событи\w*)/i;
    // Не допускаем совпадения «монтаж» внутри слова «демонтаж».
    const mountWords = /(?<![а-яё])(?:монтаж\w*|монтир\w*|установк\w*|сборк\w*)/i;
    const demountWords = /(?:демонтаж\w*|демонтир\w*|разборк\w*|сняти\w*)/i;
    const readyWords = /(?:готовност\w*|оборудован\w*.{0,35}готов\w*|готов\w*.{0,35}оборудован\w*|все\s+должно\s+стоять|все\s+должно\s+быть\s+установлен\w*|должно\s+стоять|должно\s+быть\s+готов\w*|должно\s+быть\s+установлен\w*)/i;

    const left = Math.max(
        value.lastIndexOf('.', mention.index - 1),
        value.lastIndexOf('!', mention.index - 1),
        value.lastIndexOf('?', mention.index - 1),
        value.lastIndexOf(';', mention.index - 1),
        value.lastIndexOf('\n', mention.index - 1)
    ) + 1;
    const ends = ['.', '!', '?', ';', '\n']
        .map(ch => value.indexOf(ch, mention.index))
        .filter(pos => pos !== -1);
    const right = ends.length ? Math.min(...ends) : value.length;
    const before = value.slice(left, mention.index);
    const after = value.slice(mention.index, right);

    // Сначала проверяем процессы оборудования. Они имеют приоритет над словом
    // «мероприятие» в конструкциях вроде «готовность к началу мероприятия»
    // или «демонтаж после окончания мероприятия».
    const processRoleMatches = [
        { role: 'mount', index: before.search(mountWords) },
        { role: 'demount', index: before.search(demountWords) },
        { role: 'ready', index: before.search(readyWords) }
    ].filter(item => item.index >= 0).sort((a, b) => b.index - a.index);
    const eventIndex = before.search(eventWords);

    if (processRoleMatches.length) {
        const processRole = processRoleMatches[0];
        if (eventIndex > processRole.index) {
            const between = before.slice(processRole.index, eventIndex);
            // «к началу мероприятия», «после окончания мероприятия»,
            // «монтаж перед мероприятием» — дата всё ещё относится к процессу.
            if (/(?:после|перед|до\s+мероприят|к\s+начал|окончан)/i.test(between)) {
                return processRole.role;
            }
            return 'event';
        }
        return processRole.role;
    }
    if (eventIndex >= 0) return 'event';

    // Поддерживаем и обратный порядок: «15 сентября — мероприятие»,
    // «14 сентября — монтаж», «16 сентября — демонтаж».
    const followingRoleMatches = [
        { role: 'event', index: after.search(eventWords) },
        { role: 'mount', index: after.search(mountWords) },
        { role: 'demount', index: after.search(demountWords) },
        { role: 'ready', index: after.search(readyWords) }
    ].filter(item => item.index >= 0).sort((a, b) => a.index - b.index);

    return followingRoleMatches[0]?.role || null;
}

// Определяет даты именно мероприятия, не путая их с монтажом,
// готовностью оборудования и демонтажом. Это важно, когда клиент
// перечисляет несколько разных дат в одном сообщении.
function alignDateYearToAnchor(dateValue, anchorDate) {
    const date = String(dateValue || '').match(/^(\d{4})-(\d{2})-(\d{2})(.*)$/);
    const anchor = String(anchorDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!date || !anchor) return dateValue;

    const year = Number(date[1]);
    const month = Number(date[2]);
    const day = Number(date[3]);
    const anchorYear = Number(anchor[1]);
    const candidates = [anchorYear - 1, anchorYear, anchorYear + 1]
        .filter(candidate => candidate >= 2000 && candidate <= 2100)
        .map(candidate => ({
            year: candidate,
            distance: Math.abs(new Date(candidate, month - 1, day).getTime() -
                new Date(anchorYear, Number(anchor[2]) - 1, Number(anchor[3])).getTime())
        }))
        .sort((a, b) => a.distance - b.distance);

    const selectedYear = candidates[0]?.year ?? year;
    return `${selectedYear}-${date[2]}-${date[3]}${date[4] || ''}`;
}

function extractExplicitEventDates(text) {
    const value = String(text || '').toLowerCase().replace(/ё/g, 'е');
    const mentions = parseRussianDateMentions(value);
    if (!mentions.length) return null;

    const eventWords = /(?:мероприят\w*|корпоратив\w*|конференц\w*|концерт\w*|выставк\w*|фестивал\w*|форум\w*|презентац\w*|свадьб\w*|турнир\w*|матч\w*|событи\w*)/i;
    const explicitRange = parseRussianDateRange(value);
    const eventDates = [];
    const otherProcessDates = [];

    for (const mention of mentions) {
        const role = getDateMentionRole(value, mention);
        if (role === 'event') {
            eventDates.push(mention.date.slice(0, 10));
        } else if (role === 'mount' || role === 'demount' || role === 'ready') {
            const aligned = explicitRange
                ? alignDateYearToAnchor(mention.date, explicitRange.start)
                : mention.date;
            otherProcessDates.push(aligned.slice(0, 10));
        }
    }

    // Явный диапазон «с 5 декабря ... до 8 декабря» относится к периоду проекта,
    // даже если клиент не употребил слово «мероприятие».
    if (explicitRange) {
        return {
            start: explicitRange.start,
            end: explicitRange.end,
            multiDay: explicitRange.start !== explicitRange.end,
            otherProcessDates: [...new Set(otherProcessDates)]
        };
    }

    const eventSentences = value.split(/[.!?;\n]+/).filter(sentence => eventWords.test(sentence));
    for (const sentence of eventSentences) {
        const range = parseRussianDateRange(sentence);
        if (range) {
            return {
                start: range.start,
                end: range.end,
                multiDay: range.start !== range.end,
                otherProcessDates: [...new Set(otherProcessDates)]
            };
        }
    }

    const unique = [...new Set(eventDates)];
    if (!unique.length) return null;
    unique.sort();
    return {
        start: unique[0],
        end: unique.length > 1 ? unique[unique.length - 1] : unique[0],
        multiDay: unique.length > 1,
        otherProcessDates: [...new Set(otherProcessDates)]
    };
}

function applyExplicitEventDates(state, text) {
    const dates = extractExplicitEventDates(text);
    if (!dates) return false;

    const p = state.project;
    const keepTime = (current, date) => {
        const time = String(current || '').match(/\s+(\d{1,2}:\d{2})$/)?.[1] || '';
        return `${date}${time ? ` ${time}` : ''}`;
    };

    // Явная дата мероприятия из сообщения клиента приоритетнее ошибочного
    // распределения дат моделью по порядку упоминания.
    p.dateStart = keepTime(p.dateStart, dates.start);

    if (dates.multiDay) {
        p.dateEnd = keepTime(p.dateEnd, dates.end);
        p.multiDay = true;
    } else {
        const currentEndDate = String(p.dateEnd || '').slice(0, 10);
        const currentEndBelongsToOtherProcess = (dates.otherProcessDates || []).includes(currentEndDate);
        const shouldSetSameDayEnd = p.multiDay !== true ||
            !currentEndDate ||
            currentEndDate === dates.start ||
            currentEndBelongsToOtherProcess;

        if (shouldSetSameDayEnd) {
            p.dateEnd = keepTime(p.dateEnd, dates.start);
            p.multiDay = false;
        }
    }

    state.confirmationStatus = state.confirmationStatus || {};
    state.confirmationStatus.dateStart = 'confirmed';
    if (p.dateEnd) state.confirmationStatus.dateEnd = 'confirmed';
    if (state.deferredFields) {
        delete state.deferredFields.dateStart;
        delete state.deferredFields.dateEnd;
        delete state.deferredFields.dateConflict;
    }
    return true;
}

function applyExplicitReadinessDateTime(state, text) {
    const source = String(text || '').trim();
    const readiness = source.match(/готовност\w*/i) ||
        source.match(/оборудован\w*.{0,35}готов\w*/i) ||
        source.match(/должн[аоы]?\s+быть\s+готов\w*/i);
    if (!readiness || !state?.project) return false;

    // Начинаем именно со слова «готовность/готово», чтобы дата монтажа,
    // упомянутая раньше в том же предложении, не была принята за readyDate.
    let readinessClause = source.slice(readiness.index).split(/[.!?;\n]/)[0];
    const nextProcess = readinessClause.search(/,\s*(?:демонтаж\w*|демонтир\w*|монтаж\w*|монтир\w*|мероприят\w*)/i);
    if (nextProcess >= 0) readinessClause = readinessClause.slice(0, nextProcess);
    const time = parseReadinessTime(readinessClause);
    if (!time) return false;

    const dateMentions = parseRussianDateMentions(readinessClause);
    let date = dateMentions.length
        ? String(dateMentions[dateMentions.length - 1].date || '').slice(0, 10)
        : String(state.project.readyDate || '').slice(0, 10);

    if (!date && /(?:в\s+этот\s+же\s+день|того\s+же\s+дня|в\s+тот\s+же\s+день)/i.test(readinessClause)) {
        date = String(state.project.dateStart || state.project.dateEnd || '').slice(0, 10);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;

    if (state.project.dateStart && typeof alignDateYearToAnchor === 'function') {
        date = alignDateYearToAnchor(date, state.project.dateStart);
    }
    state.project.readyDate = `${date} ${time}`;
    state.project.readyDateTimeRange = null;
    state.project.readyDateApproximate = /(?:около|примерно|приблизительно|ориентировочно|где-то|где то)/i.test(readinessClause);
    state.confirmationStatus = state.confirmationStatus || {};
    state.confirmationStatus.readyDate = state.project.readyDateApproximate ? 'tentative' : 'confirmed';
    if (state.deferredFields) delete state.deferredFields.readyDate;
    return true;
}

function applyDirectContextualAnswers(state, text, expectedField = null) {
    const value = String(text || '').trim();
    const lower = value.toLowerCase().replace(/ё/g, 'е');
    if (!value) return;

    if (expectedField === 'readyDate' && applyRelativeReadiness(state, text)) return;
    if (expectedField === 'readyDate' && isDeferred(state, 'readyDate') &&
        /После переноса мероприятия/.test(String(state.deferredFields.readyDate || ''))) {
        if (/(?:оставить|оставляем|пусть будет|как было|на прежн\w* дат\w*)/i.test(lower)) {
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.readyDate = 'confirmed';
            if (state.deferredFields) delete state.deferredFields.readyDate;
            return;
        }

        // Если клиент выбрал перенос готовности, меняем только дату,
        // сохраняя ранее согласованное время. При отсутствии явной даты
        // используем новую дату мероприятия.
        if (/(?:перенест\w*|переносим|на новую дат\w*|на дат\w* мероприяти\w*)/i.test(lower)) {
            const dateMentions = parseRussianDateMentions(value);
            const explicitDate = dateMentions.length
                ? String(dateMentions[dateMentions.length - 1].date || '').slice(0, 10)
                : '';
            const targetDate = explicitDate || String(state.project.dateStart || '').slice(0, 10);
            if (/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
                const previousTime = String(state.project.readyDate || '').match(/\s+(\d{1,2}:[0-5]\d)$/)?.[1] || '';
                state.project.readyDate = `${targetDate}${previousTime ? ` ${previousTime}` : ''}`;
                state.confirmationStatus = state.confirmationStatus || {};
                state.confirmationStatus.readyDate = 'confirmed';
                if (state.deferredFields) delete state.deferredFields.readyDate;
                return;
            }
        }
    }

    // Явное исправление продолжительности должно обновлять и уже заданный multiDay.
    // Если клиент меняет однодневное мероприятие на многодневное, старая дата
    // окончания не должна автоматически становиться датой окончания нового периода.
    const oneDayMatch = lower.match(/(?:в\s+один\s+день|один\s+день|однодневн[а-яё]*|только\s+один\s+день)/i);
    const multiDayMatch = lower.match(/(?:несколько\s+дней|многодневн[а-яё]*|(?<![а-яё\d])(?:2|3|4|5|6|7|два|три|четыре|пять)\s+дн(?:я|ей)(?![а-яё])|(?<![а-яё])двух\s+дн|(?<![а-яё])тр[её]х\s+дн)/i);
    const isNegatedDuration = match => {
        if (!match) return false;
        const prefix = lower.slice(Math.max(0, match.index - 8), match.index);
        return /(?:\bне\s+(?:в\s+)?)$/i.test(prefix);
    };
    const validOneDayMatch = isNegatedDuration(oneDayMatch) ? null : oneDayMatch;
    const validMultiDayMatch = isNegatedDuration(multiDayMatch) ? null : multiDayMatch;
    const durationMatch = !validOneDayMatch
        ? validMultiDayMatch
        : !validMultiDayMatch
            ? validOneDayMatch
            : (validOneDayMatch.index > validMultiDayMatch.index ? validOneDayMatch : validMultiDayMatch);

    if (durationMatch) {
        const nextMultiDay = durationMatch === validMultiDayMatch;
        const previousMultiDay = state.project.multiDay;
        state.project.multiDay = nextMultiDay;

        if (nextMultiDay && previousMultiDay !== true) {
            state.project.dateEnd = null;
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.dateEnd = 'unknown';
            if (state.deferredFields) delete state.deferredFields.dateEnd;
        }
    }

    const readinessExpected = expectedField === 'readyDate' || expectedField === 'readyDateTime';
    const hasReadyContext = readinessExpected ||
        /готовност\w*/i.test(lower) ||
        /(?:оборудован\w*|все\s+должно\s+стоять|всё\s+должно\s+стоять|конструкц\w*).{0,100}(?:готов\w*|стоя\w*|установлен\w*|к\s*\d{1,2})/i.test(lower) ||
        /(?:должно\s+быть\s+готово|должны\s+быть\s+готовы|всё\s+должно\s+стоять|все\s+должно\s+стоять)/i.test(lower);

    // «В один день» / «мероприятие один день» задаёт ту же дату окончания.
    // Если время окончания неизвестно, calculateMissing спросит только время.
    if (expectedField === 'dateEnd' && /(?:всё?\s+в\s+один\s+день|мероприятие\s+один\s+день|один\s+день\s+только|только\s+один\s+день)/i.test(lower) && hasDateOrDateTime(state.project.dateStart)) {
        const currentEndTime = String(state.project.dateEnd || '').match(/\s+(\d{1,2}:\d{2})$/)?.[1] || '';
        state.project.dateEnd = `${String(state.project.dateStart).slice(0, 10)}${currentEndTime ? ` ${currentEndTime}` : ''}`;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.dateEnd = currentEndTime ? 'confirmed' : 'tentative';
        if (state.deferredFields) delete state.deferredFields.dateEnd;
    }

    // «В этот же день» означает дату текущего мероприятия, а не новую дату.
    if (/(?:в\s+этот\s+же\s+день|того\s+же\s+дня|в\s+тот\s+же\s+день)/i.test(lower) &&
        (expectedField === 'dateEnd' || /окончан|заканч|заверш/i.test(lower)) &&
        hasDateOrDateTime(state.project.dateStart)) {
        const currentEnd = String(state.project.dateEnd || '');
        const currentEndTime = (!hasReadyContext || /(?:окончан|закончится|заверш|до\s+\d{1,2}[:.]\d{2})/i.test(lower)) ? (currentEnd.match(/\s+(\d{1,2}:\d{2})$/)?.[1] || '') : '';
        state.project.dateEnd = `${String(state.project.dateStart).slice(0, 10)}${currentEndTime ? ` ${currentEndTime}` : ''}`;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.dateEnd = 'confirmed';
        if (state.deferredFields) delete state.deferredFields.dateEnd;
    }

    // Время готовности оборудования нельзя принимать за время окончания мероприятия.
    // Если дата готовности не названа, но клиент говорит «в этот же день», используем дату события.
    const mentions = parseRussianDateMentions(value);
    const dateRoles = mentions.map(mention => ({
        ...mention,
        role: getDateMentionRole(value, mention)
    }));
    const readyDateMentions = dateRoles.filter(mention => mention.role === 'ready');
    const eventDateMentions = dateRoles.filter(mention => mention.role === 'event');
    const explicitReadyMention = readyDateMentions[readyDateMentions.length - 1] || null;
    const eventDateForReadiness = eventDateMentions[eventDateMentions.length - 1] || null;
    const ambiguousEndDate = expectedField === 'dateEnd' && mentions.length >= 2 && /\b(?:или|либо)\b/i.test(lower);
    if (ambiguousEndDate) {
        // Не выбираем один из нескольких предложенных дней автоматически.
        state.project.dateEnd = null;
        deferField(state, 'dateEnd', `Клиент назвал несколько вариантов даты окончания: ${value}`);
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.dateEnd = 'tentative';
        return;
    }
    if (expectedField === 'readyDate' || expectedField === 'readyDateTime' || hasReadyContext) {
        const firstRangeTime = lower.match(/(?:примерно\s+|около\s+|к\s*|в\s*)+(\d{1,2})(?::([0-5]\d))?/i);
        const secondRangeTime = lower.match(/(?:или|[-–])\s*(?:к|в)?\s*(\d{1,2})(?::([0-5]\d))?/i);
        if (firstRangeTime && secondRangeTime && /\bили\b|[-–]/.test(lower)) {
            const fmt = (m) => `${String(Number(m[1])).padStart(2, '0')}:${String(m[2] || '00').padStart(2, '0')}`;
            let from = fmt(firstRangeTime), to = fmt(secondRangeTime);
            if (to < from) [from, to] = [to, from];
            state.project.readyDateTimeRange = `${from}–${to}`;
            const readyDate = explicitReadyMention?.date.slice(0, 10) ||
                String(state.project.readyDate || '').slice(0, 10) ||
                eventDateForReadiness?.date.slice(0, 10) || '';
            if (readyDate && /^\d{4}-\d{2}-\d{2}$/.test(readyDate)) {
                state.project.readyDate = `${readyDate} ${from}`;
                state.project.readyDateApproximate = true;
                state.confirmationStatus = state.confirmationStatus || {};
                state.confirmationStatus.readyDate = 'tentative';
                if (state.deferredFields) delete state.deferredFields.readyDate;
            }
        }
    }

    if (hasReadyContext && /(?:\b\d{1,2}:[0-5]\d\b|(?:^|\s)(?:в|к|до|около|примерно)\s*\d{1,2}(?!\d)|(?:^|\s)\d{1,2}\s*(?:утра|дня|вечера|ночи)(?=\s|$|[,.;!?]))/i.test(lower)) {
        let readyDate = explicitReadyMention?.date.slice(0, 10) || eventDateForReadiness?.date.slice(0, 10) || '';
        if (!readyDate && /(?:в\s+этот\s+же\s+день|того\s+же\s+дня|в\s+тот\s+же\s+день)/i.test(lower)) {
            readyDate = String(state.project.dateStart || state.project.dateEnd || '').slice(0, 10);
        }
        if (!readyDate && hasDateOrDateTime(state.project.readyDate)) {
            readyDate = String(state.project.readyDate).slice(0, 10);
        }
        const time = parseReadinessTime(value);
        if (readyDate && time) {
            if (!state.project.readyDateTimeRange) state.project.readyDate = `${readyDate} ${time}`;
            state.project.readyDateApproximate = Boolean(state.project.readyDateTimeRange) || /(?:около|примерно|приблизительно|ориентировочно|где-то|где то)/i.test(value);
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.readyDate = state.project.readyDateApproximate ? 'tentative' : 'confirmed';
            if (state.deferredFields) delete state.deferredFields.readyDate;
        }
    }

    // В первом описании проекта дата готовности часто указывается отдельной фразой:
    // «С 5 по 8 декабря, всё должно стоять 4 декабря».
    const readinessMention = explicitReadyMention || eventDateForReadiness ||
        (mentions.length === 1 ? mentions[0] : null);
    if (hasReadyContext && readinessMention) {
        const readyDateOnly = readinessMention.date.slice(0, 10);
        if (!state.project.readyDate || !hasDateOrDateTime(state.project.readyDate) ||
            !String(state.project.readyDate).startsWith(readyDateOnly)) {
            state.project.readyDate = readyDateOnly;
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.readyDate = 'confirmed';
            if (state.deferredFields) delete state.deferredFields.readyDate;
        }
    }
    const assignDateIfUseful = (field, candidate) => {
        if (!candidate) return;
        if (!state.project[field] || !hasDateOrDateTime(state.project[field]) || (!hasDateAndTime(state.project[field]) && hasDateAndTime(candidate))) {
            state.project[field] = candidate;
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus[field] = 'confirmed';
            if (state.deferredFields) delete state.deferredFields[field];
        }
    };
    // Если в одном сообщении есть дата готовности, не принимаем её за дату окончания.
    const eventMentions = eventDateMentions.length
        ? eventDateMentions
        : (hasReadyContext ? [] : mentions);
    if (eventMentions.length >= 2) {
        assignDateIfUseful('dateStart', eventMentions[0].date);
        assignDateIfUseful('dateEnd', eventMentions[1].date);
    } else if (eventMentions.length === 1) {
        const candidate = eventMentions[0].date;
        if (expectedField === 'dateEnd' || /(?:окончан|закончится|заверш|до какого времени)/i.test(lower)) assignDateIfUseful('dateEnd', candidate);
        else if (expectedField === 'readyDate' || /(?:готовност|оборудован.{0,20}готово)/i.test(lower)) assignDateIfUseful('readyDate', candidate);
        else if (expectedField === 'dateStart' || /(?:начало|начнется|начнётся|старт|репетиц|^с\s+\d{1,2}\s+(?:январ|феврал|март|апрел|ма|июн|июл|август|сентябр|октябр|ноябр|декабр))/i.test(lower)) assignDateIfUseful('dateStart', candidate);
    }

    // Диапазон дат из первого описания проекта: «с 5 декабря по 12».
    const range = parseRussianDateRange(value);
    if (range) {
        // Явный диапазон дат в сообщении клиента надёжнее даты, которую мог
        // неточно извлечь LLM. Обновляем даты из текста, сохраняя уже известное время.
        const preserveTime = (currentValue, date) => {
            const time = String(currentValue || '').match(/^\d{4}-\d{2}-\d{2}\s+(\d{1,2}:\d{2})$/)?.[1];
            return `${date}${time ? ` ${time}` : ''}`;
        };
        state.project.dateStart = preserveTime(state.project.dateStart, range.start);
        state.project.dateEnd = preserveTime(state.project.dateEnd, range.end);
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.dateStart = 'confirmed';
        state.confirmationStatus.dateEnd = 'confirmed';
        if (state.deferredFields) {
            delete state.deferredFields.dateStart;
            delete state.deferredFields.dateEnd;
        }
    }

    // Если клиент явно назвал дату мероприятия, она важнее порядка остальных дат.
    applyExplicitEventDates(state, text);

    // Конкретная дата монтажа хранится в существующем mountTime.
    // Не переносим её в дату мероприятия и не путаем с демонтажом.
    const explicitMountMention = dateRoles.filter(mention => mention.role === 'mount').slice(-1)[0];
    if (explicitMountMention && /(?<![а-яё])(?:монтаж\w*|монтир\w*|установк\w*)/i.test(lower)) {
        state.project.mount = state.project.mount || 'any';
        state.project.mountTime = explicitMountMention.date;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.mountTime = 'confirmed';
        if (state.deferredFields) { delete state.deferredFields.mount; delete state.deferredFields.mountTime; }

        // mountTime в текущей схеме хранит дату (ISO), а не дедлайн.
        // Поэтому точное ограничение «до 7 утра» дополнительно сохраняем
        // в additionalInfo, не превращая его в ложное время начала монтажа.
        const mountClause = lower.match(/(?:монтаж\w*|монтир\w*|установк\w*)[^.;\n]{0,120}/i)?.[0] || '';
        const deadline = mountClause.match(/(?:до|к)\s*(\d{1,2})(?::([0-5]\d))?\s*(?:час(?:а|ов)?|утра|дня|вечера)?/i);
        if (deadline) {
            const hour = String(Number(deadline[1])).padStart(2, '0');
            const minute = String(deadline[2] || '00').padStart(2, '0');
            const note = `Крайний срок монтажа: до ${hour}:${minute}`;
            const currentInfo = String(state.project.additionalInfo || '').trim();
            if (!currentInfo.toLowerCase().includes(note.toLowerCase())) {
                state.project.additionalInfo = [currentInfo, note].filter(Boolean).join('; ');
            }
        }
    }

    // Сохраняем монтаж за день до события и демонтаж после окончания,
    // даже если клиент сообщил это в первом длинном сообщении.
    if (/(?:монтаж|монтир\w*|установк\w*).{0,100}за день(?:\s+до)?/i.test(lower)) {
        state.project.mount = state.project.mount || 'any';
        state.project.mountTime = state.project.mountTime || 'За день до начала мероприятия';
        if (state.deferredFields) { delete state.deferredFields.mount; delete state.deferredFields.mountTime; }
    }
    const meansAfterEvent = /(?:сразу|немедленно|сразу же)\s+после\s+(?:окончания\s+)?(?:мероприятия|события)|после\s+окончания\s+мероприятия/i.test(lower);
    const explicitDemountAfterEvent = meansAfterEvent && (expectedField === 'demount' || /демонтаж|демонтир\w*|сняти\w*/i.test(lower));
    if (explicitDemountAfterEvent || /(?:демонтаж|демонтир\w*|сняти\w*).{0,120}(?:сразу после|после окончания|после конца|около\s*\d{1,2}(?::\d{2})?)/i.test(lower)) {
        const timeMatch = lower.match(/(?:около|примерно|предварительно около)\s*(\d{1,2}(?::\d{2})?)/i);
        if (explicitDemountAfterEvent) {
            state.project.demount = 'after_event';
            state.project.demountTime = null;
        } else {
            state.project.demount = state.project.demount || 'deadline';
            state.project.demountTime = state.project.demountTime || (timeMatch ? `Сразу после окончания мероприятия, ориентировочно ${timeMatch[1]}` : 'Сразу после окончания мероприятия');
        }
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.demount = 'confirmed';
        if (state.deferredFields) { delete state.deferredFields.demount; delete state.deferredFields.demountTime; }
    }

    // Позднее уточнение лифта: «он есть 3 на 2 метра» должно обновлять
    // и тип лифта, и размеры, даже если воронка уже дошла до итогов.
    const historyText = (state.history || []).slice(-10).map(x => `${x.role || ''} ${x.text || x.content || ''}`).join(' ');
    const dims = value.match(/(\d+(?:[,.]\d+)?)\s*(?:м|метр(?:а|ов)?)?\s*(?:×|х|x|на)\s*(\d+(?:[,.]\d+)?)\s*(?:м|метр(?:а|ов)?)?/i);
    if (dims && /(?:лифт|грузов|подъем|подъем|размеры лифта)/i.test(historyText) && /(?:есть|имеется|он есть|грузовой)/i.test(lower)) {
        state.project.lift = 'has_lift';
        state.project.liftDimensions = `${dims[1].replace(',', '.')}×${dims[2].replace(',', '.')} м`;
        if (state.deferredFields) { delete state.deferredFields.lift; delete state.deferredFields.liftDimensions; }
    }
}


function hasExplicitTimeInText(text) {

    if (!text) {
        return false;
    }

    return /\b\d{1,2}[:.]\d{2}\b/.test(
        String(text)
    );
}


function isNotAnAddress(value) {

    if (!value) {
        return true;
    }

    const normalized =
        String(value)
            .trim()
            .toLowerCase()
            .replace(/[.!?]+$/g, '');

    const invalidValues = [
        'улица', 'на улице', 'помещение', 'в помещении', 'под навесом',
        'навес', 'газон', 'трава', 'грунт', 'асфальт', 'плитка'
    ];
    if (invalidValues.includes(normalized)) return true;

    // Не позволяем случайно сохранить фразу с датами/временем как адрес.
    if (/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[:.]\d{2}\b|\b\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)\b/i.test(normalized)) return true;
    if (/(?:начало|окончание|закончится|готовность оборудования|дата мероприятия|даты мероприятия)/i.test(normalized) && !/(?:ул\.?|улиц|проспект|пр-т|переулок|проезд|площадь|шоссе|город|г\.)/i.test(normalized)) return true;
    return false;
}


function normalizeNotRequired(value) {

    if (
        value === null ||
        value === undefined
    ) {
        return value;
    }

    const normalized =
        String(value)
            .trim()
            .toLowerCase()
            .replace(/[.!?]+$/g, '');

    const notRequired = [
        'нет',
        'не требуется',
        'не нужно',
        'не нужен',
        'не нужна',
        'не нужны',
        'не надо',
        'не понадобится'
    ];

    if (
        notRequired.includes(
            normalized
        )
    ) {
        return 'not_required';
    }

    return value;
}


function displayProjectValue(value) {
    if (value === 'not_required') return 'Не требуется';
    if (value === 'unknown' || value === 'не знаю' || value === 'неизвестно') return 'Нужно уточнить';
    return value;
}


function normalizeNumber(value) {

    if (
        value === null ||
        value === undefined ||
        value === ''
    ) {
        return null;
    }

    if (
        typeof value === 'number' &&
        Number.isFinite(value)
    ) {
        return value;
    }

    const str = String(value)
        .replace(',', '.')
        .trim();

    // Не превращаем диапазоны («100–150», «2-3») в первое число.
    // Поля, которые поддерживают диапазоны, обрабатывают их отдельно.
    if (/^\s*\d+(?:\.\d+)?\s*[–—-]\s*\d+(?:\.\d+)?\s*$/.test(str)) return null;

    const matches = [...str.matchAll(/\d+(?:\.\d+)?/g)];
    if (matches.length !== 1) return null;
    const match = matches[0];
    const number = Number(match[0]);

    return Number.isFinite(number)
        ? number
        : null;
}


function normalizeEquipment(value) {

    if (!Array.isArray(value)) {
        return [];
    }

    const allowed = Object.keys(EQUIPMENT);

    const normalized = value
        .map(item => String(item).trim())
        .filter(item =>
            allowed.includes(item)
        );

    // "Полный комплекс" = все четыре направления
    if (normalized.includes('all')) {
        return [
            'sound',
            'led',
            'light',
            'stage'
        ];
    }

    return [
        ...new Set(normalized)
    ];
}


const EVENT_SHORT_LABELS = {
    concerts: 'Концерты и фестивали',
    conferences: 'Конференции, презентации и TV-проекты',
    corporate: 'Корпоративы и торжества',
    exhibitions: 'Выставки',
    sports: 'Спортивные мероприятия'
};

// «Концерты и фестивали (Мюзикл)»: короткая категория и то, как клиент назвал мероприятие.
function formatEventForSummary(p) {
    const category = EVENT_SHORT_LABELS[p.eventType] || getEventLabel(p.eventType);
    const original = String(p.eventTypeOriginal || '').trim();
    if (!original) return category;

    const normalize = value => String(value).toLowerCase().replace(/ё/g, 'е').replace(/[&,]/g, ' ').replace(/\s+/g, ' ').trim();
    const same = normalize(original) === normalize(category) ||
        normalize(original) === normalize(getEventLabel(p.eventType));
    if (same) return category;
    if (!EVENT_SHORT_LABELS[p.eventType]) return original;

    return `${category} (${original})`;
}

function getEventLabel(value) {
    if (isUnknown(value)) return 'Нужно уточнить';
    return EVENT_TYPES[value]?.label || value || 'Не указано';
}


function getLevelLabel(value) {
    if (isUnknown(value)) return 'Нужно уточнить';
    return LEVELS[value]?.label || value || 'Не указано';
}


function getPersonnelLabel(value) {
    if (isUnknown(value)) return 'Нужно уточнить';
    return PERSONNEL[value]?.label || value || 'Не указано';
}


function getPlaceLabel(value) {
    if (isUnknown(value)) return 'Нужно уточнить';
    return PLACES[value]?.label || value || 'Не указано';
}


function getEquipmentLabels(items) {

    if (!Array.isArray(items)) {
        return [];
    }

    return items.map(
        item =>
            EQUIPMENT[item]?.label ||
            item
    );
}


// «Стенд фирмы Комунарка», «компания Ромашка»: название после слов «фирма / компания / бренд».
function extractEventNameFromText(text) {
    const source = String(text || '');
    const keyword = source.match(/(?:фирм[аыуе]|компани[яиюе]|бренд[а-яё]*|организаци[яиюе])/i);
    if (!keyword) return null;

    const rest = source.slice(keyword.index + keyword[0].length).trim();
    // Юридическая форма и заключённое в кавычки название — единое имя компании.
    const legalQuoted = rest.match(/^(ООО|ОАО|ЗАО|ОДО|ЧУП|УП|ИП)\s*[«"“]([^»"”]{2,100})[»"”]/i);
    const legalPlain = rest.match(/^(ООО|ОАО|ЗАО|ОДО|ЧУП|УП|ИП)\s+([A-ZА-ЯЁ][A-Za-zА-Яа-яЁё0-9-]*(?:\s+[A-ZА-ЯЁ][A-Za-zА-Яа-яЁё0-9-]*){0,4})/i);
    const quoted = rest.match(/^[«"“]([^»"”]{2,100})[»"”]/);
    const plain = rest.match(/^([A-ZА-ЯЁ][A-Za-zА-Яа-яЁё0-9-]*(?:\s+[A-ZА-ЯЁ][A-Za-zА-Яа-яЁё0-9-]*){0,4})/);
    let value = legalQuoted
        ? `${legalQuoted[1].toUpperCase()} «${legalQuoted[2].trim()}»`
        : legalPlain
            ? `${legalPlain[1].toUpperCase()} ${legalPlain[2].trim()}`
            : quoted
            ? quoted[1].trim()
            : plain?.[1]?.trim();
    if (!value || /^(?:ООО|ОАО|ЗАО|ОДО|ЧУП|УП|ИП)$/i.test(value)) return null;
    if (/^(?:Мы|Я|Наша|Наш|Наше|Это|Она|Он|Есть|Нужно|Нужна|Нужен|Если|Как|Что|Мне|Нам)$/i.test(value)) return null;
    return value;
}

function inferEventTypeFromText(text) {
    const raw = String(text || '').trim().replace(/[.!?]+$/g, '');
    const value = raw.toLowerCase().replace(/ё/g, 'е');
    if (!value) return null;
    const rules = [
        { category: 'exhibitions', re: /(?:выставк|стенд(?:а|е|ы|ов)?(?:\s+(?:компани|фирм|бренд)[а-я]*)?|экспозици|промо[- ]?зон|выставочн)/i },
        { category: 'sports', re: /(?:спортивн|матч|турнир|спартакиад|марафон|легк[а-яё]*\s+атлетик[а-яё]*)/i },
        { category: 'corporate', re: /(?:корпоратив|юбиле|свадьб|тимбилдинг|награждени|открыти\s+(?:магазин|заведени))/i },
        { category: 'conferences', re: /(?:конференц|презентац|форум|саммит|конгресс|семинар|телевизионн|tv[- ]?проект|пресс[- ]конференц)/i },
        { category: 'concerts', re: /(?:спектакл|театр|опера|балет|концерт|фестивал|шоу[- ]?программ|выступлени|open\s*air)/i }
    ];
    const found = rules.find(rule => rule.re.test(value));
    if (!found) return null;
    // Если клиент указал уточнение в скобках, сохраняем именно его,
    // даже когда всё сообщение длиннее 70 символов.
    const exhibitionDetail = found.category === 'exhibitions'
        ? raw.match(/выставк[а-яё]*\s*\(([^)]{1,100})\)/i)
        : null;
    if (exhibitionDetail) {
        return { category: found.category, original: exhibitionDetail[1].trim().slice(0, 120) };
    }

    // Короткий ответ сохраняем дословно (например, «Стенд фирмы Комунарка»).
    // В длинном сообщении сохраняем распознанное название формата.
    let original = raw;
    if (raw.length > 70 || /\b\d{1,2}[:.]\d{2}\b|\b\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)\b/i.test(raw)) {
        const matchedTerm = raw.match(found.re);
        original = matchedTerm ? matchedTerm[0] : raw.slice(0, 70);
    }
    return { category: found.category, original: original.slice(0, 120) };
}

// Дополнительные периоды аренды. Это снимок текущего набора периодов,
// который DeepSeek возвращает с учётом currentProject. Отсутствующее поле
// означает «не менять», пустой массив — явное отсутствие дополнительных периодов.
function normalizeAdditionalPeriods(rawPeriods, sourceText = '') {
    if (!Array.isArray(rawPeriods)) return undefined;
    const grouped = new Map();
    for (const rawPeriod of rawPeriods) {
        if (!rawPeriod || typeof rawPeriod !== 'object') continue;
        const dateStart = normalizeExtractedDate(rawPeriod.dateStart, sourceText);
        const dateEnd = normalizeExtractedDate(rawPeriod.dateEnd || rawPeriod.dateStart, sourceText);
        if (!dateStart || !dateEnd) continue;
        const startDay = dateStart.slice(0, 10);
        const endDay = dateEnd.slice(0, 10);
        if (endDay < startDay) continue;
        const key = `${startDay}|${endDay}`;
        if (!grouped.has(key)) grouped.set(key, { dateStart, dateEnd, equipment: [], notes: [] });
        const target = grouped.get(key);
        for (const rawItem of (Array.isArray(rawPeriod.equipment) ? rawPeriod.equipment : [])) {
            const item = typeof rawItem === 'string' ? { category: rawItem, details: '' } : rawItem;
            if (!item || typeof item !== 'object') continue;
            const category = String(item.category || '').trim().toLowerCase();
            if (!['sound', 'led', 'light', 'stage'].includes(category)) continue;
            const details = cleanString(item.details || item.name || '');
            if (!target.equipment.some(x => x.category === category && x.details === details)) {
                target.equipment.push({ category, details });
            }
        }
        const note = cleanString(rawPeriod.note || '');
        if (note && !target.notes.includes(note)) target.notes.push(note);
    }
    return [...grouped.values()]
        .filter(item => item.equipment.length)
        .map(({ notes, ...item }) => ({ ...item, ...(notes.length ? { note: notes.join('; ') } : {}) }))
        .sort((a, b) => a.dateStart.localeCompare(b.dateStart));
}

function getEquipmentDetailForCategory(project, category) {
    const fields = {
        stage: ['stageDetails', 'stageSurface'],
        sound: ['soundDetails', 'backline', 'soundRider'],
        light: ['lightDetails', 'lightFixtures'],
        led: ['ledDetails', 'ledContent', 'ledSuspension']
    };
    return (fields[category] || [])
        .filter(field => project?.[field])
        .map(field => `${field}: ${cleanString(project[field])}`)
        .join('; ');
}

function setEquipmentDetailForCategory(project, category, value) {
    const fields = {
        stage: { primary: 'stageDetails', secondary: ['stageSurface'] },
        sound: { primary: 'soundDetails', secondary: ['backline', 'soundRider'] },
        light: { primary: 'lightDetails', secondary: ['lightFixtures'] },
        led: { primary: 'ledDetails', secondary: ['ledContent', 'ledSuspension'] }
    };
    const config = fields[category];
    if (!config) return;
    project[config.primary] = value || null;
    for (const field of config.secondary) project[field] = null;
}

function reconcileEarliestRentalPeriod(state, additionalPeriods) {
    const project = state?.project;
    if (!project || !Array.isArray(additionalPeriods) || !additionalPeriods.length) return additionalPeriods;

    // Если основная дата ещё не была определена, первый по времени период
    // становится основным. Остальные остаются дополнительными.
    if (!project.dateStart) {
        const earliestIndex = additionalPeriods.reduce((best, item, index) =>
            String(item.dateStart).slice(0, 10) < String(additionalPeriods[best].dateStart).slice(0, 10) ? index : best, 0);
        const earliest = additionalPeriods[earliestIndex];
        project.dateStart = earliest.dateStart;
        project.dateEnd = earliest.dateEnd;
        project.equipment = [...new Set((earliest.equipment || []).map(x => x.category))];
        for (const category of ['sound', 'led', 'light', 'stage']) {
            const match = (earliest.equipment || []).find(x => x.category === category);
            setEquipmentDetailForCategory(project, category, match ? (match.details || null) : null);
        }
        if (state.confirmationStatus) {
            state.confirmationStatus.dateStart = 'confirmed';
            state.confirmationStatus.dateEnd = 'confirmed';
            state.confirmationStatus.equipment = 'confirmed';
        }
        if (state.deferredFields) {
            delete state.deferredFields.dateStart;
            delete state.deferredFields.dateEnd;
            delete state.deferredFields.equipment;
        }
        project.readyDate = null;
        project.readyDateTimeRange = null;
        project.readyChoice = null;
        if (state.confirmationStatus) state.confirmationStatus.readyDate = 'unknown';
        if (state.deferredFields) delete state.deferredFields.readyDate;
        return additionalPeriods.filter((_, index) => index !== earliestIndex);
    }

    const mainStart = String(project.dateStart).slice(0, 10);
    const earliestIndex = additionalPeriods.reduce((best, item, index) =>
        String(item.dateStart).slice(0, 10) < String(additionalPeriods[best].dateStart).slice(0, 10) ? index : best, 0);
    const earliest = additionalPeriods[earliestIndex];
    if (String(earliest.dateStart).slice(0, 10) >= mainStart) return additionalPeriods;

    // Самый ранний период становится основным. Старый основной период
    // переносится в additionalPeriods вместе с прежним составом оборудования.
    const categoriesWithDetails = ['sound', 'led', 'light', 'stage'].filter(category => getEquipmentDetailForCategory(project, category));
    const oldMainCategories = [...new Set([...(Array.isArray(project.equipment) ? project.equipment : []), ...categoriesWithDetails])]
        .filter(category => ['sound', 'led', 'light', 'stage'].includes(category));
    const oldMainEquipment = oldMainCategories
        .map(category => ({ category, details: getEquipmentDetailForCategory(project, category) }));
    const oldMain = {
        dateStart: project.dateStart,
        dateEnd: project.dateEnd || project.dateStart,
        equipment: oldMainEquipment,
        note: 'Ранее указанный основной период; перенесён после определения более ранней даты'
    };

    project.dateStart = earliest.dateStart;
    project.dateEnd = earliest.dateEnd;
    project.equipment = [...new Set(earliest.equipment.map(x => x.category))];
    for (const category of ['sound', 'led', 'light', 'stage']) {
        const match = earliest.equipment.find(x => x.category === category);
        if (match) setEquipmentDetailForCategory(project, category, match.details || null);
        else if (oldMainEquipment.some(x => x.category === category)) setEquipmentDetailForCategory(project, category, null);
    }
    // Готовность относится к основному периоду. После его автоматической смены
    // старое значение нельзя переносить на новую дату.
    project.readyDate = null;
    project.readyDateTimeRange = null;
    project.readyChoice = null;
    if (state.confirmationStatus) state.confirmationStatus.readyDate = 'unknown';
    if (state.deferredFields) delete state.deferredFields.readyDate;
    return [...additionalPeriods.filter((_, index) => index !== earliestIndex), oldMain]
        .filter(item => item.equipment && item.equipment.length)
        .sort((a, b) => String(a.dateStart).localeCompare(String(b.dateStart)));
}

// ============================================================
// NORMALIZE AI DATA
// ============================================================

function normalizeExtractedData(
    raw,
    sourceText = ''
) {

    if (
        !raw ||
        typeof raw !== 'object'
    ) {
        return {};
    }

    const data = {};

    // --------------------------------------------------------
    // CLIENT
    // --------------------------------------------------------

    if (raw.client) {
        const normalizedClient = {};
        if (raw.client.name !== undefined) normalizedClient.name = cleanString(raw.client.name);
        if (raw.client.company !== undefined) normalizedClient.company = cleanString(raw.client.company);
        if (Object.keys(normalizedClient).length) data.client = normalizedClient;
    }


    // --------------------------------------------------------
    // PROJECT
    // --------------------------------------------------------

    const p = raw.project || raw;

    if (p.eventType !== undefined) {
        const value = cleanString(p.eventType);
        if (value && Object.keys(EVENT_TYPES).includes(value)) data.eventType = value;
    }

    if (p.eventTypeOriginal !== undefined) {
        data.eventTypeOriginal = cleanString(p.eventTypeOriginal);
    }


    if (p.eventLevel !== undefined) {

        const value =
            cleanString(p.eventLevel);

        if (
            value &&
            Object.keys(LEVELS)
                .includes(value)
        ) {
            data.eventLevel = value;
        }
    }


    if (p.guestCount !== undefined) {

        if (isUnknown(p.guestCount)) {
            data.guestCount = 'unknown';
        } else if (typeof p.guestCount === 'string' && /\d+\s*(?:[–—-]|до|или)\s*\d+/i.test(p.guestCount)) {
            // Диапазон гостей нельзя сводить к одному числу при сохранении состояния.
            data.guestCount = String(p.guestCount).trim().replace(/\s*(?:до|или|[–—-])\s*/gi, '–');
        } else if (typeof p.guestCount === 'string' && /\d+\s+\d+\s*(?:человек\w*|гост\w*|участник\w*)/i.test(p.guestCount)) {
            const range = p.guestCount.match(/(\d+)\s+(\d+)/);
            data.guestCount = `${range[1]}–${range[2]}`;
        } else {
            const number =
                normalizeNumber(
                    p.guestCount
                );

            if (number !== null) {
                data.guestCount = number;
            }
        }
    }


    // --------------------------------------------------------
    // DATES
    // --------------------------------------------------------

    for (const field of ['dateStart', 'dateEnd', 'readyDate']) {
        if (p[field] === undefined || p[field] === null || p[field] === '') continue;
        const normalizedDate = normalizeExtractedDate(p[field], sourceText);
        if (normalizedDate) data[field] = normalizedDate;
    }


    const normalizedAdditionalPeriods = normalizeAdditionalPeriods(p.additionalPeriods, sourceText);
    if (normalizedAdditionalPeriods !== undefined) data.additionalPeriods = normalizedAdditionalPeriods;

    // --------------------------------------------------------
    // LOCATION
    // --------------------------------------------------------

    if (p.location !== undefined) {

        const value =
            cleanString(p.location);

        if (
            value &&
            !isNotAnAddress(value)
        ) {
            data.location = value;
        }
    }


    // --------------------------------------------------------
    // PLACE
    // --------------------------------------------------------

    if (p.place !== undefined) {

        const value =
            cleanString(p.place);

        if (
            value &&
            Object.keys(PLACES)
                .includes(value)
        ) {
            data.place = value;
        }
    }


    // --------------------------------------------------------
    // FLOOR
    // --------------------------------------------------------

    if (p.floor !== undefined) {

        if (isUnknown(p.floor)) {
            data.floor = 'unknown';
        } else if (typeof p.floor === 'string' && /^\s*\d+\s*(?:[–—-]|до|или)\s*\d+\s*$/.test(p.floor)) {
            // Этажи «2–3» — диапазон, не сводим его к первому числу.
            data.floor = p.floor.trim().replace(/\s*(?:до|или|[–—-])\s*/gi, '–');
        } else {
            const floor = normalizeNumber(p.floor);
            if (floor !== null) data.floor = floor;
        }
    }


    // --------------------------------------------------------
    // LIFT
    // --------------------------------------------------------

    if (p.lift !== undefined) {

        const value =
            cleanString(p.lift);

        if (
            value === 'has_lift' ||
            value === 'passenger_lift' ||
            value === 'stairs' ||
            value === 'unknown'
        ) {
            data.lift = value;
        }
    }


    // --------------------------------------------------------
    // LIFT DIMENSIONS
    // --------------------------------------------------------

    if (
        p.liftDimensions !== undefined
    ) {
        data.liftDimensions =
            cleanString(
                p.liftDimensions
            );
    }


    // --------------------------------------------------------
    // EQUIPMENT
    // --------------------------------------------------------

    if (
        p.equipment !== undefined
    ) {

        const equipment =
            normalizeEquipment(
                p.equipment
            );

        if (equipment.length > 0) {
            data.equipment =
                equipment;
        }
    }


    if (
        p.equipmentDetails !== undefined
    ) {
        data.equipmentDetails =
            normalizeNotRequired(
                cleanString(
                    p.equipmentDetails
                )
            );
    }


    // --------------------------------------------------------
    // EQUIPMENT DETAILS
    // --------------------------------------------------------

    if (p.stageDetails !== undefined) {
        data.stageDetails =
            normalizeNotRequired(
                cleanString(
                    p.stageDetails
                )
            );
    }

    if (p.stageSurface !== undefined) {
        data.stageSurface =
            normalizeNotRequired(
                cleanString(
                    p.stageSurface
                )
            );
    }

    if (p.soundDetails !== undefined) {
        data.soundDetails =
            normalizeNotRequired(
                cleanString(
                    p.soundDetails
                )
            );
    }

    if (p.backline !== undefined) {
        data.backline =
            normalizeNotRequired(
                cleanString(
                    p.backline
                )
            );
    }

    if (p.soundRider !== undefined) {
        data.soundRider =
            normalizeNotRequired(
                cleanString(
                    p.soundRider
                )
            );
    }

    if (p.lightDetails !== undefined) {
        data.lightDetails =
            normalizeNotRequired(
                cleanString(
                    p.lightDetails
                )
            );
    }

    if (p.lightFixtures !== undefined) {
        data.lightFixtures =
            normalizeNotRequired(
                cleanString(
                    p.lightFixtures
                )
            );
    }

    if (p.ledDetails !== undefined) {
        data.ledDetails =
            normalizeNotRequired(
                cleanString(
                    p.ledDetails
                )
            );
    }

    if (p.ledContent !== undefined) {
        data.ledContent =
            normalizeNotRequired(
                cleanString(
                    p.ledContent
                )
            );
    }

    if (p.ledSuspension !== undefined) {
        data.ledSuspension =
            normalizeNotRequired(
                cleanString(
                    p.ledSuspension
                )
            );
    }

    if (p.budget !== undefined) {
        const budget = cleanString(p.budget);
        if (budget) data.budget = budget;
    }

    if (p.eventName !== undefined) {
        const eventName = cleanString(p.eventName);
        if (eventName) data.eventName = eventName;
    }

    if (p.additionalServices !== undefined) {
        data.additionalServices =
            normalizeNotRequired(
                cleanString(
                    p.additionalServices
                )
            );
    }

    if (p.specialConditions !== undefined) {
        data.specialConditions =
            normalizeNotRequired(
                cleanString(
                    p.specialConditions
                )
            );
    }


    // --------------------------------------------------------
    // PERSONNEL
    // --------------------------------------------------------

    if (
        p.personnel !== undefined
    ) {

        const value =
            cleanString(p.personnel);

        if (
            value &&
            Object.keys(PERSONNEL)
                .includes(value)
        ) {
            data.personnel = value;
        }
    }


    if (
        p.personnelDetails !== undefined
    ) {
        data.personnelDetails =
            normalizeNotRequired(
                cleanString(
                    p.personnelDetails
                )
            );
    }


    // --------------------------------------------------------
    // MOUNT
    // --------------------------------------------------------

    if (p.mount !== undefined) {

        const value =
            cleanString(p.mount);

        if (
            value &&
            Object.keys(MOUNT)
                .includes(value)
        ) {
            data.mount = value;
        }
    }


    if (p.mountTime !== undefined) {
        data.mountTime =
            cleanString(p.mountTime);
    }


    // --------------------------------------------------------
    // DEMOUNT
    // --------------------------------------------------------

    if (
        p.demount !== undefined
    ) {

        const value =
            cleanString(p.demount);

        if (
            value &&
            Object.keys(DEMOUNT)
                .includes(value)
        ) {
            data.demount = value;
        }
    }


    if (
        p.demountTime !== undefined
    ) {
        data.demountTime =
            cleanString(
                p.demountTime
            );
    }


    // --------------------------------------------------------
    // ADDITIONAL
    // --------------------------------------------------------

    if (
        p.clientRequest !== undefined
    ) {
        data.clientRequest =
            cleanString(
                p.clientRequest
            );
    }


    if (
        p.additionalInfo !== undefined
    ) {
        data.additionalInfo =
            cleanString(
                p.additionalInfo
            );
    }


    return data;
}


// ============================================================
// MERGE PROJECT DATA
// ============================================================
//
// Важнейшее правило:
//
// Если клиент сказал:
//
// "350 человек"
//
// потом:
//
// "Нет, будет 450"
//
// 450 заменяет 350.
//
// История при этом остаётся.
//

function isUnsupportedProjectorAlternative(text) {
    const source = String(text || '').toLowerCase().replace(/ё/g, 'е');
    const mentionsProjector = /проектор\w*/i.test(source);
    const mentionsLed = /(?:\bled\b|светодиодн\w*\s+экран\w*|экран\w*|видеостен\w*)/i.test(source);
    const expressesAlternative = /(?:вместо|замен\w*|рассмотр\w*\s+(?:вариант\s+)?проектор|проектор\w*.{0,50}(?:вместо|замен))/i.test(source);
    return mentionsProjector && mentionsLed && expressesAlternative;
}

// Проектор может упоминаться в нескольких последовательных сообщениях:
// «замените на проектор», затем «экран тогда не нужен, если привезёте проектор».
// Считаем это обсуждением альтернативы, если LED уже есть в заявке или
// предыдущий вопрос Дмитрия касался LED. Это НЕ команда удалить LED.
function isExplicitLedRemovalRequest(text) {
    const source = String(text || '').toLowerCase().replace(/ё/g, 'е');
    const imperative = /(?:убер\w*|удал\w*|исключ\w*).{0,35}(?:led|экран\w*|видеостен\w*)|(?:led|экран\w*|видеостен\w*).{0,25}(?:убер\w*|удал\w*|исключ\w*)/i.test(source);
    if (imperative) return true;
    const saysNotNeeded = /(?:экран\w*|led|видеостен\w*).{0,25}(?:не\s+(?:нужен|нужно|надо|требуется))|(?:не\s+(?:нужен|нужно|надо|требуется)).{0,25}(?:экран\w*|led|видеостен\w*)/i.test(source);
    const conditionalProjector = /если.{0,60}проектор\w*/i.test(source);
    return saysNotNeeded && !conditionalProjector;
}

function isProjectorRequestInLedContext(text, state = null, expectedField = null) {
    const source = String(text || '').toLowerCase().replace(/ё/g, 'е');
    if (!/проектор\w*/i.test(source) || isExplicitLedRemovalRequest(source)) return false;
    if (isUnsupportedProjectorAlternative(source)) return true;

    const equipment = Array.isArray(state?.project?.equipment) ? state.project.equipment : [];
    const ledAlreadySelected = equipment.includes('led');
    const ledFieldExpected = ['ledDetails', 'ledContent', 'ledSuspension'].includes(expectedField);
    const recentHistory = (state?.history || []).slice(-8)
        .filter(item => item?.role === 'assistant')
        .map(item => String(item.text || item.content || ''))
        .join(' ');
    const recentLedQuestion = /(?:led|экран|видеостен)/i.test(recentHistory);
    const alternativeLanguage = /(?:вместо|замен\w*|если\s+(?:вы\s*)?(?:привез\w*|предостав\w*)|тогда\s+не\s+нужен|не\s+надо)/i.test(source);

    return alternativeLanguage && (ledAlreadySelected || ledFieldExpected || recentLedQuestion);
}

function hasExplicitEquipmentNeed(text) {
    const source = String(text || '').toLowerCase().replace(/ё/g, 'е');
    const mentions = getEquipmentMentions(source).mentioned;
    if (!mentions.length) return false;

    // Вопрос о возможностях MLK может содержать названия оборудования,
    // но это ещё не означает, что клиент выбрал его для заявки.
    // Разрешаем обновление комплекта только при явном выражении потребности.
    return /(?:нам\s+нужн\w*|мне\s+нужн\w*|нужн\w*\s+(?:звук|свет|экран|led|сцен|подиум)|требу\w*\s+(?:звук|свет|экран|led|сцен|подиум)|хотим\s+(?:заказать|арендовать|взять)|планируем\s+(?:арендовать|заказать)|заказать\s+(?:звук|свет|экран|led|сцен|подиум)|аренд\w*\s+(?:звук|свет|экран|led|сцен|подиум)|для\s+(?:мероприятия|корпоратива).{0,80}(?:нужн\w*|требу\w*))/i.test(source);
}

function getEquipmentMentions(text) {
    const source = String(text || '').toLowerCase().replace(/ё/g, 'е');
    const rules = {
        sound: /(?:звук(?:ов\w*)?|акустик\w*|микрофон\w*|звуков\w*)/i,
        led: /(?:led|светодиодн\w*\s+экран\w*|экран\w*|видеостен\w*)/i,
        light: /(?:светов\w*\s+оборудован\w*|светов\w*|свет(?!одиод)|прибор\w*\s+свет\w*|освещен\w*)/i,
        stage: /(?:сцен\w*|подиум\w*|арка\s+из\s+ферм|ферм\w*|конструкц\w*)/i
    };
    const categoryAlternation = Object.values(rules).map(rule => rule.source).join('|');
    const negativePatterns = [
        // Отдельно учитываем написания «LED-экран» и «LED экран» при явном удалении.
        /(?:^|[\s,;])(?:убрать|убери|уберите|удалить|удали|удалите|исключить|исключи|исключите)\s+(?:этот\s+)?(?:led[\s-]*экран|экран|видеостен[а-яё]*)/gi,
        new RegExp(`(?:^|[\\s,;])(?:без|убрать|убери|уберите|исключить|исключи|исключите)\\s+(?:этого\\s+|этой\\s+|эту\\s+|этот\\s+)?(?:${categoryAlternation})[а-яё]*(?:\\s*(?:и|,|а\\s+также)\\s*(?:этого\\s+|этой\\s+|эту\\s+|этот\\s+)?(?:${categoryAlternation})[а-яё]*)*`, 'gi'),
        new RegExp(`(?:^|[\\s,;])не\\s+(?:нужен|нужна|нужно|нужны|требуется|требуются|надо)\\s+(?:этот\\s+|эта\\s+|это\\s+|эти\\s+)?(?:${categoryAlternation})[а-яё]*(?:\\s*(?:и|,|а\\s+также)\\s*(?:этот\\s+|эта\\s+|это\\s+|эти\\s+)?(?:${categoryAlternation})[а-яё]*)*`, 'gi'),
        new RegExp(`(?:${categoryAlternation})[а-яё]*(?:\\s*(?:и|,|а\\s+также)\\s*(?:${categoryAlternation})[а-яё]*)*\\s+не\\s+(?:нужен|нужна|нужно|нужны|требуется|требуются|надо)(?=$|[\\s,;.!?])`, 'gi'),
        // Разговорные исправления после категории: «звук убери», «и звук не надо».
        new RegExp(`(?:${categoryAlternation})[а-яё]*(?:\\s+(?:убери|убрать|уберите|исключи|исключить|исключите|не\\s+(?:надо|нужен|нужна|нужно|нужны)))+(?=$|[\\s,;.!?])`, 'gi'),
        // В конструкциях «вместо звука нужен свет» и «замените звук на свет»
        // первая категория является удаляемой, последующие — новым комплектом.
        new RegExp(`(?:^|[\\s,;])(?:вместо|замен(?:ить|яем|ите))\\s+(?:этого\\s+|этой\\s+|эту\\s+|этот\\s+)?(?:${categoryAlternation})[а-яё]*`, 'gi')
    ];
    let negativeText = source;
    for (const pattern of negativePatterns) negativeText = negativeText.replace(pattern, ' ');

    const mentioned = Object.entries(rules)
        .filter(([, re]) => re.test(negativeText))
        .map(([key]) => key);
    const removed = Object.entries(rules)
        .filter(([, re]) => re.test(source) && !re.test(negativeText))
        .map(([key]) => key);

    const unsupportedProjectorAlternative = /проектор\w*/i.test(source) && /(?:\bled\b|светодиодн\w*\s+экран\w*|экран\w*|видеостен\w*)/i.test(source) && /(?:вместо|замен\w*|рассмотр\w*\s+(?:вариант\s+)?проектор|проектор\w*.{0,50}(?:вместо|замен))/i.test(source);
    const replacement = !unsupportedProjectorAlternative && /(?:вместо|замен(?:ить|яем|ите)|убер(?:ите|и)\s+все|только\s+(?:нужн|треб|звук|свет|экран|led|сцен|подиум|конструкц)|остав(?:ьте|ить|им)\s+только)/i.test(source);
    const clearAll = /(?:убер(?:ите|и)\s+все\s+(?:оборудован\w*|комплект\w*|позици\w*)|остав(?:ьте|ить)\s+без\s+оборудован\w*|ничего\s+из\s+оборудован\w*\s+не\s+нужно)/i.test(source);
    const cancelReplacement = /(?:остав(?:ьте|ить)\s+как\s+было|отмен(?:ите|ить)\s+(?:замену|замены)|не\s+надо\s+(?:менять|заменять)|верните\s+как\s+было)/i.test(source);
    return { mentioned, removed, replacement, clearAll, cancelReplacement, unsupportedProjectorAlternative };
}

function mergeProjectData(
    state,
    extracted,
    sourceText = '',
    options = {}
) {

    if (!extracted) return;
    if (!state.confirmationStatus) state.confirmationStatus = {};
    const source = String(sourceText || '');
    const previousEventDate = String(state.project?.dateStart || '').slice(0, 10);
    const previousReadyDate = String(state.project?.readyDate || '').slice(0, 10);
    const hasUncertainty = /\b(?:возможно|наверное|вероятно|скорее всего|предварительно|примерно|ориентировочно|не уверен(?:а)?|не точно|пока не решили|пока не определили|может быть)\b/i.test(source);
    const fieldContext = {
        eventType: /мероприят|концерт|выставк|корпоратив|конференц|фестивал|формат/i,
        eventLevel: /уровен|требован|высш|стандарт/i,
        guestCount: /гост|человек|посетител|участник/i,
        dateStart: /начал|старт|репетиц|дата/i,
        dateEnd: /окончан|заверш|заканч|дата/i,
        readyDate: /готовност|готово к|оборудован/i,
        location: /адрес|площадк|город|улиц/i,
        place: /улиц|помещени|зал|открыт|улице/i,
        floor: /этаж/i,
        lift: /лифт|лестниц|подъ[её]м/i,
        liftDimensions: /лифт|размер/i,
        personnel: /персонал|техник|монтажник|инженер/i,
        stageDetails: /сцен|конструкц|крыша|ферм|подиум/i,
        soundDetails: /звук|артист|групп|фонограмм|спикер/i,
        lightDetails: /свет|подсвет|аплайтинг/i,
        ledDetails: /led|экран|задник|пиксел/i,
        mount: /монтаж|установк/i,
        demount: /демонтаж|сняти/i
    };
    const assignStatus = (field, value) => {
        if (value === 'unknown' || value === 'не знаю' || value === 'неизвестно') state.confirmationStatus[field] = 'unknown';
        else if (value === 'not_required') state.confirmationStatus[field] = 'not_required';
        else if (hasUncertainty && fieldContext[field]?.test(source)) state.confirmationStatus[field] = 'tentative';
        else state.confirmationStatus[field] = 'confirmed';
    };

    // Client
    if (extracted.client && extracted.client.name) {
        state.client.name = extracted.client.name;
    }
    if (extracted.client && extracted.client.company) {
        const incomingCompany = String(extracted.client.company).trim();
        const currentCompany = String(state.client.company || '').trim();
        const isBareLegalForm = /^(?:ООО|ОАО|ЗАО|ОДО|ЧУП|УП|ИП)$/i.test(incomingCompany);
        const sourceText = String(source || '');
        const venueNamePattern = /(?:арен[аы]|стадион\w*|манеж\w*|дворец\s+спорт\w*|спорткомплекс\w*|площадк\w*|концертн\w*\s+зал|выставочн\w*\s+центр)/i;
        const explicitCompanyContext = /(?:представляю|представляем|от\s+имени|наша\s+компан\w*|компан\w*|организац\w*|федерац\w*|бренд\w*)/i.test(sourceText);
        const normalizedCompany = incomingCompany.toLowerCase().replace(/[«»"'.,]/g, '').replace(/\s+/g, ' ').trim();
        const normalizedLocation = String(extracted.location || '').toLowerCase().replace(/[«»"'.,]/g, '').replace(/\s+/g, ' ').trim();
        const companyIsVenue = venueNamePattern.test(incomingCompany) && !explicitCompanyContext;
        const companyIsLocation = !explicitCompanyContext && normalizedLocation && (normalizedLocation === normalizedCompany || normalizedLocation.startsWith(normalizedCompany + ' '));
        if (incomingCompany && !companyIsVenue && !companyIsLocation && !(isBareLegalForm && currentCompany.length > incomingCompany.length)) {
            state.client.company = incomingCompany;
        } else if (companyIsVenue || companyIsLocation) {
            console.log('[SALES] Ignored venue name as client company:', incomingCompany);
        }
    }


    const p = state.project;
    const unsupportedProjectorAlternative = isProjectorRequestInLedContext(source, state);

    if (extracted.eventTypeOriginal) p.eventTypeOriginal = extracted.eventTypeOriginal;

    const fields = [
        'eventType',
        'eventLevel',
        'guestCount',
        'dateStart',
        'dateEnd',
        'readyDate',
        'location',
        'place',
        'floor',
        'lift',
        'liftDimensions',

        'equipmentDetails',

        'stageDetails',
        'stageSurface',

        'soundDetails',
        'backline',
        'soundRider',

        'lightDetails',
        'lightFixtures',

        'ledDetails',
        'ledContent',
        'ledSuspension',

        'personnel',
        'personnelDetails',

        'mount',
        'mountTime',
        'demount',
        'demountTime',

        'additionalServices',
        'specialConditions',
        'budget',
        'eventName',

        'clientRequest',
        'additionalInfo'
    ];


    // Даты нельзя обновлять выводами модели из сообщения, в котором клиент
    // не называл дату. Например, ответ «6 или 7» на вопрос об этаже не должен
    // превращаться в даты начала/окончания мероприятия.
    const sourceHasExplicitDate = /(?:\b(?:19|20)\d{2}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[./]\d{1,2}(?:[./](?:\d{2}|\d{4}))?\b|\b\d{1,2}\s*(?:январ[а-яё]*|феврал[а-яё]*|март[а-яё]*|апрел[а-яё]*|ма[йяею][а-яё]*|июн[а-яё]*|июл[а-яё]*|август[а-яё]*|сентябр[а-яё]*|октябр[а-яё]*|ноябр[а-яё]*|декабр[а-яё]*))/i.test(source);
    const mainPeriodDateChanged = Boolean(
        extracted.dateStart && hasDateOrDateTime(p.dateStart) &&
        String(extracted.dateStart).slice(0, 10) !== String(p.dateStart).slice(0, 10)
    );

    for (const field of fields) {

        // Фраза о проекторе вместо LED — обсуждение недоступной альтернативы,
        // а не ответ на вопрос о характеристиках LED-экрана.
        if (unsupportedProjectorAlternative && ['ledDetails', 'ledContent', 'ledSuspension'].includes(field)) {
            continue;
        }

        if (['dateStart', 'dateEnd', 'readyDate'].includes(field) && !sourceHasExplicitDate) {
            continue;
        }

        if (
            extracted[field] !== undefined &&
            extracted[field] !== null &&
            extracted[field] !== ''
        ) {

            let incomingValue = extracted[field];

            // Клиент перенёс дату начала, а дату окончания не назвал: если окончание было
            // в тот же или на следующий день, сдвигаем его на столько же дней.
            if (field === 'dateStart' && extracted.dateEnd === undefined && hasDateOrDateTime(p.dateStart) && hasDateOrDateTime(p.dateEnd)) {
                const oldStart = parseIsoDateTime(String(p.dateStart).slice(0, 10));
                const oldEnd = parseIsoDateTime(String(p.dateEnd).slice(0, 10));
                const newStart = parseIsoDateTime(String(incomingValue).slice(0, 10));
                if (oldStart && oldEnd && newStart) {
                    const span = Math.round((oldEnd - oldStart) / 86400000);
                    const delta = Math.round((newStart - oldStart) / 86400000);
                    if (delta !== 0 && span >= 0 && span <= 1) {
                        const newEndDate = addDaysToIsoDate(String(p.dateEnd).slice(0, 10), delta);
                        const endTime = String(p.dateEnd).match(/\s+(\d{1,2}:\d{2})$/)?.[1] || '';
                        if (newEndDate) p.dateEnd = `${newEndDate}${endTime ? ` ${endTime}` : ''}`;
                    }
                }
            }

            // Клиент перенёс только дату: сохраняем ранее названное время.
            if (['dateStart', 'dateEnd', 'readyDate'].includes(field) && /^\d{4}-\d{2}-\d{2}$/.test(String(incomingValue))) {
                const previousTime = String(p[field] || '').match(/\s+(\d{1,2}:\d{2})$/)?.[1];
                if (previousTime) incomingValue = `${incomingValue} ${previousTime}`;
            }

            if (field === 'additionalInfo') {
                const currentInfo = String(p.additionalInfo || '').trim();
                const nextInfo = String(incomingValue || '').trim();
                if (nextInfo && currentInfo && !currentInfo.toLowerCase().includes(nextInfo.toLowerCase())) {
                    p.additionalInfo = `${currentInfo}; ${nextInfo}`;
                } else if (nextInfo) {
                    p.additionalInfo = currentInfo || nextInfo;
                }
            } else {
                p[field] = incomingValue;
            }
            if (field === 'readyDate') {
                p.readyDateTimeRange = null;
                if (p.readyChoice !== 'earlier') p.readyChoice = 'custom';
            }
            assignStatus(field, extracted[field]);

            if (state.deferredFields) {
                delete state.deferredFields[field];
            }
        }
    }


    // Если мероприятие перенесли, а готовность была назначена на прежнюю дату
    // мероприятия, не переносим её автоматически: оставляем значение и просим подтвердить.
    const currentEventDate = String(p.dateStart || '').slice(0, 10);
    if (previousEventDate && currentEventDate && previousEventDate !== currentEventDate &&
        previousReadyDate && previousReadyDate === previousEventDate) {
        state.deferredFields = state.deferredFields || {};
        state.deferredFields.readyDate = `После переноса мероприятия с ${previousEventDate} на ${currentEventDate} нужно подтвердить готовность: оставить ${previousReadyDate} или перенести на ${currentEventDate}`;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.readyDate = 'tentative';
    }

    if (unsupportedProjectorAlternative) {
        const projectorNote = 'Клиент рассматривает проектор вместо LED-экрана; проекторы не входят в услуги MLK.';
        const currentInfo = String(p.additionalInfo || '').trim();
        if (!currentInfo.toLowerCase().includes('рассматривает проектор вместо led-экрана')) {
            p.additionalInfo = currentInfo ? `${currentInfo}; ${projectorNote}` : projectorNote;
        }
        state.confirmationStatus = state.confirmationStatus || {};
        // Не меняем статус уже выбранного комплекта: клиент не подтвердил его замену.
    }

    // Equipment отдельно
    //
    // Если оборудование пришло через свободный текст,
    // не затираем уже выбранное оборудование,
    // а добавляем новые позиции.
    //
    // Кнопки работают иначе:
    // applyAction() передаёт полный актуальный
    // список и записывает его напрямую.

    const equipmentUpdate = getEquipmentMentions(source);
    let hasReplacementTarget = false;
    let equipmentReplacementNeedsClarification = false;
    const replacementPending = Boolean(state.pendingEquipmentReplacement);

    // Вопрос клиента об оборудовании не является командой изменить комплект.
    // Особенно важно это, когда ожидается уточнение после неполной просьбы о замене.
    const explicitEquipmentNeedInQuestion = Boolean(options.isQuestionIntent && hasExplicitEquipmentNeed(source));
    if ((!options.isQuestionIntent || explicitEquipmentNeedInQuestion) && !unsupportedProjectorAlternative) {
        const currentEquipment = Array.isArray(p.equipment) ? p.equipment : [];
        const newEquipment = normalizeEquipment(Array.isArray(extracted.equipment) ? extracted.equipment : []);
        const mentionedTargets = equipmentUpdate.mentioned.filter(item => !equipmentUpdate.removed.includes(item));
        hasReplacementTarget = newEquipment.length > 0 || mentionedTargets.length > 0;

        if (replacementPending && equipmentUpdate.cancelReplacement) {
            const previousStatus = state.pendingEquipmentReplacement.previousStatus;
            delete state.pendingEquipmentReplacement;
            if (state.deferredFields) delete state.deferredFields.equipment;
            if (previousStatus) state.confirmationStatus.equipment = previousStatus;
            else delete state.confirmationStatus.equipment;
        } else if (equipmentUpdate.clearAll) {
            p.equipment = [];
            delete state.pendingEquipmentReplacement;
            if (state.deferredFields) delete state.deferredFields.equipment;
            state.confirmationStatus.equipment = 'confirmed';
        } else if (
            (equipmentUpdate.replacement || replacementPending) &&
            !hasReplacementTarget
        ) {
            equipmentReplacementNeedsClarification = true;
            // Не стираем текущий комплект, если клиент попросил замену,
            // но ещё не сообщил, что должно войти в новый комплект.
            if (!replacementPending) {
                state.pendingEquipmentReplacement = {
                    previousStatus: state.confirmationStatus.equipment || null
                };
            }
            state.deferredFields = state.deferredFields || {};
            state.deferredFields.equipment = 'Клиент попросил заменить оборудование, но новый состав комплекта ещё не указан.';
            state.confirmationStatus.equipment = 'tentative';
        } else if (
            Array.isArray(extracted.equipment) ||
            equipmentUpdate.removed.length ||
            equipmentUpdate.replacement ||
            replacementPending
        ) {
            const replaceEquipment = replacementPending ||
                (equipmentUpdate.replacement && hasReplacementTarget) ||
                (mainPeriodDateChanged && Array.isArray(extracted.equipment));

            let nextEquipment = replaceEquipment
                ? [...newEquipment]
                : [...currentEquipment, ...newEquipment];

            if (equipmentUpdate.removed.length) {
                nextEquipment = nextEquipment.filter(item => !equipmentUpdate.removed.includes(item));
            }

            if (replaceEquipment && !newEquipment.length && mentionedTargets.length) {
                nextEquipment = [...mentionedTargets];
            }

            p.equipment = [...new Set(nextEquipment)].filter(item => ['sound', 'led', 'light', 'stage'].includes(item));
            const equipmentUncertain = hasUncertainty && /сцен|конструкц|звук|акустик|свет|экран|оборудован|ферм|подиум/i.test(source);
            state.confirmationStatus.equipment = equipmentUncertain ? 'tentative' : 'confirmed';

            delete state.pendingEquipmentReplacement;
            if (state.deferredFields) delete state.deferredFields.equipment;
        }
    }

    // Свежие технические детали могут подтвердить категорию оборудования,
    // даже если extraction не вернул её в equipment в том же ответе.
    // Не используем старые значения из state.project: иначе удалённая категория
    // могла бы автоматически добавиться обратно.
    const categoryDetailFields = {
        stage: ['stageDetails', 'stageSurface'],
        sound: ['soundDetails', 'backline', 'soundRider'],
        light: ['lightDetails', 'lightFixtures'],
        led: ['ledDetails', 'ledContent', 'ledSuspension']
    };

    for (const [category, detailFields] of Object.entries(categoryDetailFields)) {
        if ((options.isQuestionIntent && !explicitEquipmentNeedInQuestion) || unsupportedProjectorAlternative) continue;
        const hasFreshDetails = detailFields.some(field => {
            const value = extracted[field];
            return value !== undefined && value !== null && value !== '' &&
                normalizeNotRequired(cleanString(value)) !== 'not_required';
        });
        const explicitlyExcluded = equipmentUpdate.clearAll ||
            equipmentReplacementNeedsClarification ||
            (replacementPending && equipmentUpdate.cancelReplacement) ||
            equipmentUpdate.removed.includes(category) ||
            (equipmentUpdate.replacement && hasReplacementTarget && !p.equipment.includes(category));

        if (!hasFreshDetails || explicitlyExcluded) continue;

        if (!Array.isArray(p.equipment)) p.equipment = [];
        if (!p.equipment.includes(category)) p.equipment.push(category);
        if (!['confirmed', 'tentative', 'unknown'].includes(state.confirmationStatus.equipment)) {
            state.confirmationStatus.equipment = 'confirmed';
        }
        if (state.deferredFields) delete state.deferredFields.equipment;
    }

    // Дополнительные периоды — полный нормализованный снимок из AI extraction.
    // Не объединяем слепо со старым массивом: иначе исправленные сроки останутся дублями.
    if (Array.isArray(extracted.additionalPeriods)) {
        p.additionalPeriods = reconcileEarliestRentalPeriod(state, extracted.additionalPeriods);
    }

    // Если дата основного периода изменилась, технические детали категорий,
    // которые больше не входят в основной комплект, нельзя оставлять в основных
    // полях: иначе сводка покажет их как оборудование нового периода.
    if (mainPeriodDateChanged && Array.isArray(extracted.equipment)) {
        const mainCategories = new Set(Array.isArray(p.equipment) ? p.equipment : []);
        const categoryFields = {
            stage: ['stageDetails', 'stageSurface'],
            sound: ['soundDetails', 'backline', 'soundRider'],
            light: ['lightDetails', 'lightFixtures'],
            led: ['ledDetails', 'ledContent', 'ledSuspension']
        };
        for (const [category, fieldsForCategory] of Object.entries(categoryFields)) {
            if (mainCategories.has(category)) continue;
            for (const field of fieldsForCategory) {
                p[field] = null;
                if (state.deferredFields) delete state.deferredFields[field];
                if (state.confirmationStatus) delete state.confirmationStatus[field];
            }
        }
    }

    // Старые constructionRentalNotes оставляем только для совместимости с уже
    // сохранёнными заявками. Новые сообщения больше не пополняют это поле.
}


// ============================================================
// DEPENDENCY CLEANUP
// ============================================================
//
// Если клиент изменил тип мероприятия:
//
// например:
//
// corporate -> conferences
//
// guestCount больше не нужен.
//
// Если помещение -> улица,
// этаж / лифт больше не нужны.
//

function cleanDependentFields(state) {

    const p = state.project;


    // --------------------------------------------------------
    // LEVEL
    // --------------------------------------------------------

    if (
        p.eventType !== 'concerts' &&
        p.eventType !== 'sports'
    ) {
        p.eventLevel = null;
        if (state.deferredFields) delete state.deferredFields.eventLevel;
        if (state.confirmationStatus) delete state.confirmationStatus.eventLevel;
    }


    // --------------------------------------------------------
    // GUEST COUNT
    // --------------------------------------------------------

    if (
        p.eventType !== 'corporate'
    ) {
        p.guestCount = null;
        if (state.deferredFields) delete state.deferredFields.guestCount;
        if (state.confirmationStatus) delete state.confirmationStatus.guestCount;
    }


    // --------------------------------------------------------
    // FLOOR / LIFT
    // --------------------------------------------------------

    if (
        p.place !== 'indoor'
    ) {
        p.floor = null;
        p.lift = null;
        p.liftDimensions = null;
        if (state.deferredFields) {
            delete state.deferredFields.floor;
            delete state.deferredFields.lift;
            delete state.deferredFields.liftDimensions;
        }
        if (state.confirmationStatus) {
            delete state.confirmationStatus.floor;
            delete state.confirmationStatus.lift;
            delete state.confirmationStatus.liftDimensions;
        }
    }


    // Первый этаж: вопросы о лифте и его размерах не нужны.
    // Если этаж исправили на первый, убираем ранее сохранённые
    // ответы о лифте, чтобы они не влияли на дальнейшую квалификацию.
    if (p.place === 'indoor' && Number(p.floor) === 1) {
        p.lift = null;
        p.liftDimensions = null;
        if (state.deferredFields) {
            delete state.deferredFields.lift;
            delete state.deferredFields.liftDimensions;
        }
        if (state.confirmationStatus) {
            delete state.confirmationStatus.lift;
            delete state.confirmationStatus.liftDimensions;
        }
    }


    // --------------------------------------------------------
    // LIFT DIMENSIONS
    // --------------------------------------------------------

    if (
        p.lift !== 'has_lift'
    ) {
        p.liftDimensions = null;
        if (state.deferredFields) delete state.deferredFields.liftDimensions;
    }


    // --------------------------------------------------------
    // LIFT DIMENSIONS
    // --------------------------------------------------------
    // Размеры нужны только при грузовом лифте и сценических конструкциях.

    if (
        p.place !== 'indoor' ||
        p.lift !== 'has_lift' ||
        !Array.isArray(p.equipment) ||
        !p.equipment.includes('stage')
    ) {
        p.liftDimensions = null;
    }


    // --------------------------------------------------------
    // STAGE
    // --------------------------------------------------------

    if (!p.equipment.includes('stage')) {
        p.stageDetails = null;
        p.stageSurface = null;
        if (state.deferredFields) {
            delete state.deferredFields.stageDetails;
            delete state.deferredFields.stageSurface;
            delete state.deferredFields.liftDimensions;
        }
        if (state.confirmationStatus) {
            delete state.confirmationStatus.stageDetails;
            delete state.confirmationStatus.stageSurface;
            delete state.confirmationStatus.liftDimensions;
        }
    }


    // --------------------------------------------------------
    // STAGE SURFACE
    // --------------------------------------------------------

    if (
        !p.equipment.includes('stage') ||
        p.place !== 'outdoor'
    ) {
        p.stageSurface = null;
    }


    // --------------------------------------------------------
    // SOUND
    // --------------------------------------------------------

    if (!p.equipment.includes('sound')) {
        p.soundDetails = null;
        p.backline = null;
        p.soundRider = null;
        state.pendingSoundRider = false;
        if (state.deferredFields) {
            delete state.deferredFields.soundDetails;
            delete state.deferredFields.backline;
            delete state.deferredFields.soundRider;
        }
        if (state.confirmationStatus) {
            delete state.confirmationStatus.soundDetails;
            delete state.confirmationStatus.backline;
            delete state.confirmationStatus.soundRider;
        }
    }


    // --------------------------------------------------------
    // LIGHT
    // --------------------------------------------------------

    if (!p.equipment.includes('light')) {
        p.lightDetails = null;
        p.lightFixtures = null;
        if (state.deferredFields) {
            delete state.deferredFields.lightDetails;
            delete state.deferredFields.lightFixtures;
        }
        if (state.confirmationStatus) {
            delete state.confirmationStatus.lightDetails;
            delete state.confirmationStatus.lightFixtures;
        }
    }


    // --------------------------------------------------------
    // LED
    // --------------------------------------------------------

    if (!p.equipment.includes('led')) {
        p.ledDetails = null;
        p.ledContent = null;
        p.ledSuspension = null;
        if (state.deferredFields) {
            delete state.deferredFields.ledDetails;
            delete state.deferredFields.ledContent;
            delete state.deferredFields.ledSuspension;
        }
        if (state.confirmationStatus) {
            delete state.confirmationStatus.ledDetails;
            delete state.confirmationStatus.ledContent;
            delete state.confirmationStatus.ledSuspension;
        }
    }


    // --------------------------------------------------------
    // MOUNT TIME
    // --------------------------------------------------------

    if (
        p.mount !== 'night' &&
        !/^\d{4}-\d{2}-\d{2}(?:\s+\d{1,2}:\d{2})?$/.test(String(p.mountTime || '').trim())
    ) {
        // Сохраняем явно указанную календарную дату монтажа даже при mount='any'.
        // Старое значение только со временем по-прежнему очищаем, если ночной монтаж отменён.
        p.mountTime = null;
    }


    // --------------------------------------------------------
    // DEMOUNT TIME
    // --------------------------------------------------------

    if (
        p.demount !== 'deadline'
    ) {
        p.demountTime = null;
    }
}


// ============================================================
// EQUIPMENT DETAIL VALIDATION HELPERS
// ============================================================

function hasExplicitDimensions(value) {
    return /\d+\s*(?:м|метр(?:а|ов)?)?\s*(?:×|х|x|на)\s*\d+/i.test(String(value || ''));
}

// Клиент просит перейти к следующему вопросу или говорит, что уже ответил.
const SKIP_QUESTION_RE = /^(?:ну\s+|давай\s+|давайте\s+)?(?:к\s+следующему(?:\s+вопросу)?|дальше|следующий\s+вопрос|пропустим|пропустить|идем\s+дальше|идём\s+дальше|хватит\s+(?:уже\s+)?(?:спрашивать|уточнять)|уже\s+(?:говорил|сказал)[а-я]*|так\s+я\s+(?:же\s+)?(?:тебе\s+)?(?:уже\s+)?(?:сказал|говорил)[а-я]*(?:\s+уже)?)[\s.!?]*$/i;

function hasLedQuantity(value) {
    const text = String(value || '').toLowerCase().replace(/ё/g, 'е');
    // «3 экрана», «один экран», «два боковых», «центральный экран», «количество 1»,
    // «экран 8 на 4» / «экран размером 3x2 м» (один экран с размером: количество понятно).
    return (
        /\d+\s*(?:led[- ]?)?экран[а-я]*/.test(text) ||
        /(?:^|[^а-я])(?:один|одна|одно|два|две|три|четыре|пять|шесть|несколько|пара)\s+(?:led[- ]?)?(?:экран[а-я]*|боков[а-я]*|по\s+(?:бокам|центру|сторонам))/.test(text) ||
        /центральн[а-я]*\s+(?:led[- ]?)?экран|боков[а-я]*\s+(?:led[- ]?)?экран[а-я]*|экраны\s+по\s+обеим\s+сторонам/.test(text) ||
        /(?:центральн[а-я]*|боков[а-я]*)\s+\d/.test(text) ||
        /по\s+бокам\s+\d/.test(text) ||
        /количеств[а-я]*\s*[:\-—]?\s*\d+/.test(text) ||
        /\d+\s*шт/.test(text) ||
        /(?:^|[^а-я])экран(?:а)?(?![а-я])[^.;,\d]{0,25}\d+(?:[.,]\d+)?\s*(?:м\s*)?(?:[xх×*]|на)\s*\d/.test(text)
    );
}

function explicitlyUnknownDimensions(value) {
    const text = String(value || '');
    return /(?:размер\w*.{0,25}(?:неизвест|не знаю|не определ)|(?:не знаю|пока неизвестно|пока не определено|уточним позже|определим позже|на ваше усмотрение|вы сами решите|решите сами))/i.test(text) ||
        /размер\w*.{0,90}(?:в\s+(?:тз|т\s*з|техническ\w*\s+задан\w*|документ\w*|файл\w*)\s+(?:есть|указан|прописан|описан)|(?:есть|указан|прописан|описан).{0,35}(?:тз|т\s*з|документ\w*|файл\w*)|сейчас\s+пришлю|пришлю\s+(?:тз|файл|документ))/i.test(text);
}


// ============================================================
// ANSWERED BUT NEEDS FOLLOW-UP
// ============================================================
// Если клиент ответил, но автоматическое извлечение не смогло надёжно
// определить значение, сохраняем его исходный ответ в deferredFields.
// Воронка продолжает работу, а менеджер видит, что нужно уточнить.
function isDeferred(state, field) {
    return Boolean(state && state.deferredFields && state.deferredFields[field]);
}

// Распознаёт как конкретный этаж (3), так и диапазон (2–3).
// Если хотя бы один возможный этаж выше первого, нужно уточнить способ подъёма.
function isAboveFirstFloor(value) {
    if (typeof value === 'number') return value > 1;
    const text = String(value || '').trim();
    if (!text) return false;
    const numbers = text.match(/\d+/g);
    return Boolean(numbers && numbers.some(number => Number(number) > 1));
}

function deferField(state, field, rawAnswer) {
    if (!state.deferredFields) state.deferredFields = {};
    state.deferredFields[field] = String(rawAnswer || '').trim() || 'Ответ требует уточнения';
}

function isConversationalMetaMessage(text) {
    const value = String(text || '').trim();
    return /^(?:ты на связи|вы на связи|точно всё спросил|точно все спросил|а такие мероприятия вы уже работали|позови менеджера|соедини с менеджером|хочу поговорить с менеджером|кто ты|что ты умеешь)(?=$|[\s!?.,])/i.test(value);
}

function preserveUnparsedAnswer(state, field, rawAnswer, previousValue = undefined) {
    const answer = String(rawAnswer || '').trim();
    // Если клиент оставляет готовность оборудования на усмотрение MLK,
    // не повторяем вопрос о дате/времени. Менеджер согласует её при подготовке.
    if (['readyDate', 'readyDateTime'].includes(field)) {
        const readinessUnknown = /(?:пока\s+)?не\s+(?:знаю|известно|определено|определили|решили)|(?:пока\s+)?неизвестн[а-яё]*/i.test(answer);
        const readinessDeferred =
            /за\s+нескольк[а-яё]*\s+(?:час[а-яё]*|минут[а-яё]*)/i.test(answer) ||
            /за\s+\d+\s*[-–—]\s*\d+\s*(?:час[а-яё]*|минут[а-яё]*)/i.test(answer) ||
            /(?:уточн[а-яё]*.{0,35}(?:позже|с\s+площадк[а-яё]*|у\s+площадк[а-яё]*|у\s+менеджер[а-яё]*)|позже.{0,30}уточн[а-яё]*)/i.test(answer) ||
            /(?:без\s+разниц[а-яё]*|на\s+ваше\s+усмотрени[а-яё]*|не\s+принципиальн[а-яё]*|как\s+вам\s+удобн[а-яё]*|по\s+согласовани[а-яё]*|в\s+любое\s+время)/i.test(answer);

        if (readinessUnknown || readinessDeferred) {
            deferField(
                state,
                'readyDate',
                `Клиент сообщил о готовности оборудования: ${answer}`
            );
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.readyDate = readinessUnknown ? 'unknown' : 'tentative';
            return true;
        }
    }

    // Поле передаётся сюда как expectedField, то есть вопрос действительно
    // ожидал этот ответ. Не проверяем calculateMissing повторно: после частичного
    // extraction модель могла изменить другие поля, и такая проверка мешала
    // сохранить ответ на текущий вопрос.
    if (!field || !answer) return false;

    // Исправление комплекта (например, просьба заменить LED проектором)
    // не является ответом на вопрос об адресе. Само ограничение по проектору
    // сохраняется mergeProjectData() в additionalInfo, а location не трогаем.
    if (field === 'location' && isProjectorRequestInLedContext(answer, state, field)) {
        console.log('[SALES] Rejected equipment correction for location');
        return false;
    }

    // Поля, на которые клиент отвечает кнопками: первый непонятный текстовый ответ
    // не пропускает вопрос (его просто задают снова с кнопками). Пропускаем
    // поле только после второго непонятного ответа, чтобы не зациклиться.
    const BUTTON_FIELDS = ['eventType', 'equipment', 'eventLevel', 'personnel'];
    if (BUTTON_FIELDS.includes(field)) {
        const current = state.project ? state.project[field] : null;
        const hasValue = Array.isArray(current) ? current.length > 0 : (current !== null && current !== undefined && current !== '');
        if (!hasValue) {
            state.unparsedAttempts = state.unparsedAttempts || {};
            state.unparsedAttempts[field] = (state.unparsedAttempts[field] || 0) + 1;
            if (state.unparsedAttempts[field] < 2) return false;
        }
    }

    // Если этаж уже сохранён как диапазон (например, «2–3»), не переносим
    // его обратно в deferredFields: значение пригодно для следующего шага —
    // уточнения лифта — хотя точный этаж пока предварительный.
    if (field === 'floor' && /\d+\s*[–-]\s*\d+/.test(String(state.project?.floor || ''))) {
        if (state.deferredFields) delete state.deferredFields.floor;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.floor = 'tentative';
        return true;
    }

    // Если extraction уже записал значение текущего поля, не перезаписываем
    // нормализованный результат исходной фразы клиента.
    if (state.project && state.project[field] !== null &&
        state.project[field] !== undefined && state.project[field] !== '') {
        const currentValue = state.project[field];
        const extractionUpdatedField = previousValue !== undefined && currentValue !== previousValue;
        if (extractionUpdatedField) {
            // Extraction уже записал новое значение текущего поля. Не превращаем
            // успешный результат в deferred/tentative из-за fallback-механизма.
            return true;
        }
        // Если значение существовало до сообщения и не изменилось, сохраняем
        // прежнюю защиту: клиент мог пытаться исправить его, но extraction не понял.
        deferField(state, field, `Клиент уточнил: ${answer}. Нужно проверить и при необходимости обновить значение.`);
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus[field] = 'tentative';
        return true;
    }

    // Если из-за состояния воронки ожидаемым полем ошибочно оказался location,
    // но последнее сообщение Дмитрия спрашивало именно о готовности оборудования,
    // короткий ответ «к 10:00» всё равно относится к readyDate, а не к адресу.
    if (field === 'location') {
        const lastAssistantPrompt = [...(state.history || [])].reverse()
            .find(item => item?.role === 'assistant');
        const askedAboutReadiness = /(?:готовност\w*|оборудован\w*.{0,35}готов\w*|должно\s+быть\s+готов\w*)/i
            .test(String(lastAssistantPrompt?.text || lastAssistantPrompt?.content || ''));
        if (askedAboutReadiness && !/(?:готовност\w*|монтаж\w*|демонтаж\w*|мероприят\w*)/i.test(answer)) {
            const timeOnly = parseTimeAnswer(answer);
            if (timeOnly) {
                const existingReadyDate = String(state.project?.readyDate || '').match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
                if (existingReadyDate) {
                    state.project.readyDate = `${existingReadyDate} ${timeOnly}`;
                    state.confirmationStatus = state.confirmationStatus || {};
                    state.confirmationStatus.readyDate = 'confirmed';
                    if (state.deferredFields) delete state.deferredFields.readyDate;
                } else {
                    deferField(state, 'readyDate', `Клиент ответил о времени готовности: ${answer}. Нужно уточнить дату готовности.`);
                    state.confirmationStatus = state.confirmationStatus || {};
                    state.confirmationStatus.readyDate = 'tentative';
                }
                console.log('[SALES] Routed time-only readiness answer away from location');
                return true;
            }
        }
    }

    // Ответ на вопрос об адресе нельзя сохранять как адрес, если по смыслу
    // это дата/время готовности, монтажа или мероприятия. Такой fallback
    // ранее записывал целиком фразу «готовность к 10:00 20 января» в location.
    if (field === 'location' && (
        /(?:готовност\w*|готов\w*\s+оборудован\w*|оборудован\w*.{0,20}готов\w*|готово\s+к|монтаж\w*|монтир\w*|демонтаж\w*|мероприят\w*|начал\w*|окончан\w*)/i.test(answer) ||
        /\b(?:19|20)\d{2}-\d{1,2}-\d{1,2}\b/.test(answer) ||
        /\b\d{1,2}\s*(?:январ[а-яё]*|феврал[а-яё]*|март[а-яё]*|апрел[а-яё]*|ма[йяею][а-яё]*|июн[а-яё]*|июл[а-яё]*|август[а-яё]*|сентябр[а-яё]*|октябр[а-яё]*|ноябр[а-яё]*|декабр[а-яё]*)/i.test(answer)
    )) {
        console.log('[SALES] Rejected non-location answer for location');
        return false;
    }

    const deferredFields = new Set([
        'guestCount', 'personnel', 'place', 'floor', 'lift',
        'dateConflict', 'eventType', 'eventLevel', 'equipment'
    ]);
    const rawTextFields = new Set([
        'location', 'liftDimensions', 'personnelDetails',
        'stageDetails', 'stageSurface', 'soundDetails',
        'soundRider', 'backline', 'lightDetails', 'lightFixtures',
        'ledDetails', 'ledContent', 'ledSuspension',
        'mount', 'mountTime', 'demount', 'demountTime',
        'additionalServices', 'specialConditions'
    ]);
    const isSoundRiderMeta = field === 'soundRider' && (
        /^(?:текстом|файлом|в сообщении|позже|сейчас|пришлю|отправлю|да|есть)$/i.test(answer) ||
        /(?:ты на связи|вы на связи|алло|ау|привет)/i.test(answer)
    );

    if (deferredFields.has(field) || isSoundRiderMeta) {
        deferField(state, field, answer);
        console.log(`[SALES] Field deferred instead of repeated: ${field}`);
        return true;
    }

    if (rawTextFields.has(field)) {
        state.project[field] = answer;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus[field] = 'tentative';
        if (state.deferredFields) delete state.deferredFields[field];
        console.log(`[SALES] Raw answer saved to ${field}`);
        return true;
    }

    return false;
}

const DEFERRED_FIELD_LABELS = {
    eventType: 'Формат мероприятия',
    equipment: 'Не удалось однозначно определить оборудование',
    eventLevel: 'Уровень технических требований',
    guestCount: 'Количество гостей',
    personnel: 'Требуемый персонал',
    personnelDetails: 'Детали работы персонала',
    dateStart: 'Дата и время начала',
    dateEnd: 'Дата и время окончания',
    eventTimes: 'Время начала и окончания мероприятия',
    dateStartTime: 'Время начала мероприятия',
    dateEndTime: 'Время окончания мероприятия',
    readyDate: 'Время готовности оборудования',
    readyDateTime: 'Время готовности оборудования',
    dateConflict: 'Проверка последовательности дат начала и окончания',
    ledDetails: 'Тип, расположение и размеры LED-экранов',
    ledContent: 'Контент для LED-экранов',
    ledSuspension: 'Способ установки LED-экранов',
    place: 'Место проведения: улица или помещение',
    eventDays: 'Продолжительность мероприятия',
    city: 'Город площадки',
    stageDetails: 'Сценические конструкции',
    stageDims: 'Размеры сценических конструкций',
    stageSurface: 'Покрытие площадки для сцены',
    soundDetails: 'Звуковая программа',
    soundRider: 'Звуковой райдер',
    backline: 'Бэклайн',
    lightDetails: 'Задачи по свету',
    lightFixtures: 'Требования к световым приборам',
    mount: 'Условия монтажа',
    mountTime: 'Дата и время монтажа',
    demount: 'Условия демонтажа',
    demountTime: 'Дата и время демонтажа',
    floor: 'Этаж площадки',
    lift: 'Тип лифта / способ подъёма',
    liftDimensions: 'Размеры лифта'
};

// ============================================================
// CITY HELPERS
// ============================================================

const KNOWN_CITY_RE = /(?:минск|брест|гомел|гродн|витебск|могил[её]в|барановичи|бобруйск|борисов|пинск|орша|мозыр|солигорск|новополоцк|лид[аы]|молодечно|полоцк|жлобин|светлогорск|речиц|слуцк|кобрин|слоним|волковыск|смолевич|заславл|дзержинск|фаниполь|марьина\s+горка|москв|санкт-петербург|петербург|питер|киев|вильнюс|варшав|риг[аеи]|таллин|тбилиси|ереван|алматы|астан|ташкент|баку|казан|екатеринбург|новосибирск|краснодар|сочи|смоленск|самар|воронеж|minsk)/i;

// В адресе уже есть город: запятая («Минск, парк Горького»), название города или «г.».
const CITY_CANON = [
    [/^минск/i, 'Минск'], [/^брест/i, 'Брест'], [/^гомел/i, 'Гомель'], [/^гродн/i, 'Гродно'], [/^витебск/i, 'Витебск'],
    [/^могил[её]в/i, 'Могилёв'], [/^барановичи/i, 'Барановичи'], [/^бобруйск/i, 'Бобруйск'], [/^борисов/i, 'Борисов'],
    [/^пинск/i, 'Пинск'], [/^орш/i, 'Орша'], [/^мозыр/i, 'Мозырь'], [/^солигорск/i, 'Солигорск'], [/^новополоцк/i, 'Новополоцк'],
    [/^лид[аеы]/i, 'Лида'], [/^молодечн/i, 'Молодечно'], [/^полоцк/i, 'Полоцк'], [/^жлобин/i, 'Жлобин'], [/^слуцк/i, 'Слуцк'],
    [/^москв/i, 'Москва'], [/^санкт-петербург|^петербург|^питер/i, 'Санкт-Петербург'], [/^киев/i, 'Киев'], [/^вильнюс/i, 'Вильнюс'],
    [/^варшав/i, 'Варшава'], [/^риг[аеи]/i, 'Рига'], [/^казан/i, 'Казань'], [/^сочи/i, 'Сочи']
];

// «в минске» -> «Минск»; незнакомые города оставляем как написал клиент.
function canonicalCity(answer) {
    const value = String(answer || '').trim();
    const found = CITY_CANON.find(([re]) => re.test(value));
    if (found) return found[1];
    return value.charAt(0).toUpperCase() + value.slice(1);
}

// Из ответа вроде «извини, не написал. Орша» берём только город.
function parseCityAnswer(text) {
    const raw = String(text || '').trim().replace(/[.!]+$/, '');
    const words = raw.split(/[\s,.;:!?]+/).filter(Boolean);

    for (const word of words) {
        const found = CITY_CANON.find(([re]) => re.test(word));
        if (found) return found[1];
    }

    const parts = raw.split(/[.!?,;]+/).map(part => part.trim()).filter(Boolean);
    const last = (parts[parts.length - 1] || raw).replace(/^(?:это\s+)?(?:в|во|г\.?|город)\s+/i, '').trim();

    if (!last || last.length > 30 || last.split(/\s+/).length > 3) return null;
    if (/(?:извин|не\s+|пока|потом|уточн|написал|забыл|знаю|сам)/i.test(last)) return null;
    return last.charAt(0).toUpperCase() + last.slice(1);
}

function locationHasCity(location) {
    const value = String(location || '');
    return /,/.test(value) || KNOWN_CITY_RE.test(value) || /(?:^|\s)(?:г\.|гор\.|город)\s*[А-ЯЁA-Z]/.test(value);
}

// ============================================================
// EVENT DAYS HELPERS
// ============================================================

function addDaysToIsoDate(dateOnly, days) {
    const parsed = parseIsoDateTime(String(dateOnly || '').slice(0, 10));
    if (!parsed) return null;
    parsed.setDate(parsed.getDate() + days);
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}

// Если готовность выбрана кнопкой («в день мероприятия» / «за день до») и
// клиент перенёс дату начала, переносим и готовность. Дату, которую клиент
// назвал сам, не трогаем.
function syncReadyDate(state) {
    const p = state.project;
    if (!['event_day', 'day_before'].includes(p.readyChoice) || !p.readyDerivedFrom) return;
    if (!hasDateOrDateTime(p.dateStart) || !hasDateOrDateTime(p.readyDate)) return;

    const startDate = String(p.dateStart).slice(0, 10);
    if (startDate === p.readyDerivedFrom) return;

    const derive = d => (p.readyChoice === 'day_before' ? addDaysToIsoDate(d, -1) : d);
    const readyDate = String(p.readyDate).slice(0, 10);

    if (readyDate === derive(p.readyDerivedFrom)) {
        const time = String(p.readyDate).match(/\s+(\d{1,2}:\d{2})$/)?.[1] || '';
        p.readyDate = `${derive(startDate)}${time ? ` ${time}` : ''}`;
    }
    p.readyDerivedFrom = startDate;
}

// Для мероприятия в один день дата окончания равна дате начала
// (или следующему дню, если мероприятие идёт после полуночи).
// Клиент выбирает только время.
function syncEventDays(state) {
    const p = state.project;
    if (p.multiDay !== false || !hasDateOrDateTime(p.dateStart)) return;

    const startDate = String(p.dateStart).slice(0, 10);
    const endDate = hasDateOrDateTime(p.dateEnd) ? String(p.dateEnd).slice(0, 10) : '';
    const endTime = String(p.dateEnd || '').match(/\s+(\d{1,2}:\d{2})$/)?.[1] || '';

    if (!endDate || (endDate !== startDate && endDate !== addDaysToIsoDate(startDate, 1))) {
        p.dateEnd = `${startDate}${endTime ? ` ${endTime}` : ''}`;
    }

    // Мероприятие в один день, но заканчивается после полуночи («до 00:00», «до 2 ночи»):
    // окончание переносим на следующую дату. Границу ставим на 08:00, чтобы опечатку
    // вроде «с 19:00 до 18:00» не принять за ночное окончание.
    const startTime = String(p.dateStart).match(/\s+(\d{1,2}):(\d{2})$/);
    const finalEnd = String(p.dateEnd || '');
    const finalEndTime = finalEnd.match(/\s+(\d{1,2}):(\d{2})$/);

    if (startTime && finalEndTime && finalEnd.slice(0, 10) === startDate) {
        const startMinutes = Number(startTime[1]) * 60 + Number(startTime[2]);
        const endMinutes = Number(finalEndTime[1]) * 60 + Number(finalEndTime[2]);
        if (endMinutes <= startMinutes && endMinutes <= 8 * 60) {
            p.dateEnd = `${addDaysToIsoDate(startDate, 1)} ${finalEndTime[1]}:${finalEndTime[2]}`;
        }
    }
}

// Подготавливает даты перед расчётом следующего шага воронки.
// Вызывается явно после изменения данных клиента. calculateMissing() использует
// эту функцию только на копии состояния, чтобы оставаться read-only.
function prepareProjectDates(state) {
    if (!state || !state.project) return;
    const p = state.project;

    // Сохраняем прежний порядок: до блока дат воронка должна пройти
    // формат, оборудование, уровень/число гостей и персонал.
    if (!p.eventType && !isDeferred(state, 'eventType')) return;
    if (
        state.pendingEquipmentReplacement ||
        ((!Array.isArray(p.equipment) || p.equipment.length === 0) && !isDeferred(state, 'equipment'))
    ) return;
    if (
        (p.eventType === 'concerts' || p.eventType === 'sports') &&
        !p.eventLevel && !isDeferred(state, 'eventLevel')
    ) return;
    if (
        p.eventType === 'corporate' &&
        (p.guestCount === null || p.guestCount === undefined) &&
        !isDeferred(state, 'guestCount')
    ) return;
    if (!p.personnel && !isDeferred(state, 'personnel')) return;
    if (p.personnel === 'other' && !p.personnelDetails && !isDeferred(state, 'personnelDetails')) return;

    syncEventDays(state);
    syncReadyDate(state);

    const hasStartDate = hasDateOrDateTime(p.dateStart);
    const hasEndDate = hasDateOrDateTime(p.dateEnd);
    if (p.multiDay !== true && p.multiDay !== false && hasStartDate && hasEndDate) {
        p.multiDay = String(p.dateStart).slice(0, 10) !== String(p.dateEnd).slice(0, 10);
    }

    // Проверка готовности выполняется только тогда, когда известны обе даты
    // и время: это сохраняет прежний момент валидации.
    if (!hasDateAndTime(p.dateStart) || !hasDateAndTime(p.dateEnd) || !hasDateAndTime(p.readyDate)) return;

    const startDate = parseIsoDateTime(p.dateStart);
    const endDate = parseIsoDateTime(p.dateEnd);
    // Если даты мероприятия конфликтуют, сначала просим исправить именно их.
    // Не отклоняем готовность до устранения этого конфликта.
    if (startDate && endDate && endDate < startDate) return;

    const readyDate = parseIsoDateTime(p.readyDate);
    if (startDate && readyDate && readyDate > startDate) {
        const rejectedReadyDate = String(p.readyDate);
        deferField(
            state,
            'readyDate',
            `Указана готовность ${rejectedReadyDate}, но мероприятие начинается ${p.dateStart}. Нужно уточнить дату и время готовности оборудования.`
        );
        p.readyDate = null;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.readyDate = 'tentative';
    }
}

// ============================================================
// CALCULATE MISSING
// ============================================================
//
// Порядок здесь — это фактический порядок воронки.
//
// 1. Формат
// 2. Оборудование
// 3. Уровень / гости
// 4. Персонал
// 5. Дата + время начала
// 6. Дата + время окончания
// 7. Готовность оборудования
// 8. Адрес
// 9. Место
// 10. Этаж
// 11. Лифт
// 12. Размеры лифта
// 13. Детали оборудования
// 14. Монтаж
// 15. Демонтаж
// 16. Дополнительные услуги
// 17. Особые условия

function calculateMissing(state) {

    // Работаем с копией: вспомогательная проверка не должна менять заявку,
    // даже если её вызвали при проверке устаревшей кнопки или построении сводки.
    const evaluationState = {
        ...state,
        project: { ...state.project },
        deferredFields: { ...(state.deferredFields || {}) },
        confirmationStatus: { ...(state.confirmationStatus || {}) }
    };
    prepareProjectDates(evaluationState);

    const p = evaluationState.project;
    const equipment = Array.isArray(p.equipment) ? p.equipment : [];
    const missing = [];

    // --------------------------------------------------------
    // 1. EVENT TYPE
    // --------------------------------------------------------

    if (!p.eventType && !isDeferred(evaluationState, 'eventType')) {

        missing.push({
            field: 'eventType',
            action: 'ask_format'
        });

        return missing;
    }


    // --------------------------------------------------------
// 2. EQUIPMENT
// --------------------------------------------------------

if (
    state.pendingEquipmentReplacement ||
    ((!Array.isArray(p.equipment) || p.equipment.length === 0) && !isDeferred(evaluationState, 'equipment'))
) {

    missing.push({
        field: 'equipment',
        action: 'ask_equipment'
    });

    return missing;
}


// --------------------------------------------------------
// 3. LEVEL / GUEST COUNT
// --------------------------------------------------------

if (
    p.eventType === 'concerts' ||
    p.eventType === 'sports'
) {

    if (!p.eventLevel && !isDeferred(evaluationState, 'eventLevel')) {

        missing.push({
            field: 'eventLevel',
            action: 'ask_level'
        });

        return missing;
    }

} else if (
    p.eventType === 'corporate'
) {

    if (
        (p.guestCount === null || p.guestCount === undefined) &&
        !isDeferred(evaluationState, 'guestCount')
    ) {

        missing.push({
            field: 'guestCount',
            action: 'ask_guest_count'
        });

        return missing;
    }
}


    // --------------------------------------------------------
    // 4. PERSONNEL
    // --------------------------------------------------------

    if (!p.personnel && !isDeferred(evaluationState, 'personnel')) {

        missing.push({
            field: 'personnel',
            action: 'ask_personnel'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 4.1 PERSONNEL DETAILS
    // --------------------------------------------------------

    if (
        p.personnel === 'other' &&
        !p.personnelDetails &&
        !isDeferred(evaluationState, 'personnelDetails')
    ) {

        missing.push({
            field: 'personnelDetails',
            action: 'text_question'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 5. DATES + TIME
    // --------------------------------------------------------
    // Порядок: один день / несколько -> дата начала -> дата окончания
    // (только для нескольких дней) -> время начала и окончания одним вопросом
    // -> готовность оборудования (дата + время, это влияет на стоимость).
        const hasStartDate = hasDateOrDateTime(p.dateStart);
    const hasEndDate = hasDateOrDateTime(p.dateEnd);

    if (p.multiDay !== true && p.multiDay !== false) {
        missing.push({ field: 'eventDays', action: 'ask_days' });
        return missing;
    }

    if (!hasStartDate) {
        missing.push({ field: 'dateStart', action: 'ask_date_start' });
        return missing;
    }

    if (p.multiDay && !hasEndDate) {
        missing.push({ field: 'dateEnd', action: 'ask_date_end' });
        return missing;
    }

    const startHasTime = hasDateAndTime(p.dateStart);
    const endHasTime = hasDateAndTime(p.dateEnd);

    if (!startHasTime && !endHasTime) {
        missing.push({ field: 'eventTimes', action: 'text_question' });
        return missing;
    }
    if (!startHasTime) {
        missing.push({ field: 'dateStartTime', action: 'text_question', dateField: 'dateStart', label: 'начала мероприятия/репетиции', value: p.dateStart });
        return missing;
    }
    if (!endHasTime) {
        missing.push({ field: 'dateEndTime', action: 'text_question', dateField: 'dateEnd', label: 'окончания мероприятия', value: p.dateEnd });
        return missing;
    }

    const readinessDeferredText = String(evaluationState.deferredFields?.readyDate || '');
    const readinessDeferred = isDeferred(evaluationState, 'readyDate');

    // Системно отклонённая дата (готовность позже начала мероприятия) —
    // не обычный ответ клиента «пока не знаю». Её нельзя пропускать как
    // безобидное отложенное уточнение.
    if (readinessDeferred && /Указана готовность .{1,80}, но мероприятие начинается/i.test(readinessDeferredText)) {
        missing.push({ field: 'readyDate', action: 'ask_ready_date' });
        return missing;
    }

    // После переноса даты мероприятия прежняя готовность требует отдельного
    // внимания. Это также не обычный отложенный ответ клиента.
    if (readinessDeferred && /После переноса мероприятия/i.test(readinessDeferredText)) {
        missing.push({ field: 'readyDate', action: 'confirm_ready_date_after_event_move' });
        return missing;
    }

    // Обычный ответ клиента, который пока нельзя уточнить, не блокирует
    // квалификацию. Системные конфликты обработаны выше.
    const clientReadinessDeferred = readinessDeferred;

    if (!hasDateOrDateTime(p.readyDate) && !clientReadinessDeferred) {
        missing.push({
            field: 'readyDate',
            action: p.readyChoice === 'earlier' ? 'ask_ready_date' : 'ask_ready_choice'
        });
        return missing;
    }
    if (!clientReadinessDeferred && !hasDateAndTime(p.readyDate)) {
        missing.push({ field: 'readyDateTime', action: 'text_question', dateField: 'readyDate', label: 'готовности оборудования', value: p.readyDate });
        return missing;
    }

    // Не подтверждаем заявку, если окончание стоит раньше начала.
    const startDate = parseIsoDateTime(p.dateStart);
    const endDate = parseIsoDateTime(p.dateEnd);
    if (startDate && endDate && endDate < startDate) {
        missing.push({ field: 'dateConflict', action: 'ask_date_conflict' });
        return missing;
    }


    // --------------------------------------------------------
    // 6. LOCATION
    // --------------------------------------------------------

    if (!p.location && !isDeferred(evaluationState, 'location')) {

        missing.push({
            field: 'location',
            action: 'text_question'
        });

        return missing;
    }

    // Адрес назван без города («футбольный манеж»): уточняем город один раз.
    if (p.location && !p.city && !isDeferred(evaluationState, 'city') && !locationHasCity(p.location)) {

        missing.push({
            field: 'city',
            action: 'text_question'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 7. PLACE
    // --------------------------------------------------------

    if (!p.place && !isDeferred(evaluationState, 'place')) {

        missing.push({
            field: 'place',
            action: 'ask_place'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 8. FLOOR
    // --------------------------------------------------------

    if (
        p.place === 'indoor' &&
        p.floor === null &&
        !isDeferred(evaluationState, 'floor')
    ) {

        missing.push({
            field: 'floor',
            action: 'text_question'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 9. LIFT
    // --------------------------------------------------------
    // Помещение + 2 этаж и выше
    // --------------------------------------------------------

    if (
        p.place === 'indoor' &&
        isAboveFirstFloor(p.floor) &&
        !p.lift &&
        !isDeferred(evaluationState, 'lift')
    ) {

        missing.push({
            field: 'lift',
            action: 'ask_lift'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 10. LIFT DIMENSIONS
    // --------------------------------------------------------
    // Размеры уточняем только если площадка выше первого этажа,
    // есть грузовой лифт и в заявке присутствуют сценические конструкции.
    // При неизвестном этаже сначала уточняем этаж; на первом этаже
    // вопросы о лифте и его размерах не задаём.
    // --------------------------------------------------------

    if (
        p.place === 'indoor' &&
        isAboveFirstFloor(p.floor) &&
        p.lift === 'has_lift' &&
        Array.isArray(p.equipment) && equipment.includes('stage') &&
        !p.liftDimensions &&
        !isDeferred(evaluationState, 'liftDimensions')
    ) {

        missing.push({
            field: 'liftDimensions',
            action: 'text_question'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 11. EQUIPMENT DETAILS
    // --------------------------------------------------------

    // STAGE
    if (
        equipment.includes('stage') &&
        !p.stageDetails &&
        !isDeferred(evaluationState, 'stageDetails')
    ) {

        missing.push({
            field: 'stageDetails',
            action: 'text_question'
        });

        return missing;
    }


    // STAGE DIMENSIONS: клиент назвал конструкцию («арка из ферм»), но без размеров.
    // Спрашиваем один раз.
    if (
        equipment.includes('stage') &&
        p.stageDetails &&
        !p.stageDimsAsked &&
        !hasExplicitDimensions(p.stageDetails) &&
        !explicitlyUnknownDimensions(p.stageDetails) &&
        !isDeferred(evaluationState, 'stageDetails')
    ) {

        missing.push({
            field: 'stageDims',
            action: 'text_question'
        });

        return missing;
    }


    // STAGE SURFACE
    if (
        equipment.includes('stage') &&
        p.place === 'outdoor' &&
        !p.stageSurface &&
        !isDeferred(evaluationState, 'stageSurface')
    ) {

        missing.push({
            field: 'stageSurface',
            action: 'text_question'
        });

        return missing;
    }


    // SOUND
    if (
        equipment.includes('sound') &&
        !p.soundDetails &&
        !isDeferred(evaluationState, 'soundDetails')
    ) {

        missing.push({
            field: 'soundDetails',
            action: 'text_question'
        });

        return missing;
    }


    // SOUND RIDER
    if (
        equipment.includes('sound') &&
        !p.soundRider &&
        !isDeferred(evaluationState, 'soundRider')
    ) {

        missing.push({
            field: 'soundRider',
            action: 'ask_sound_rider'
        });

        return missing;
    }


    // BACKLINE
    if (
        equipment.includes('sound') &&
        !p.backline &&
        !isDeferred(evaluationState, 'backline')
    ) {

        missing.push({
            field: 'backline',
            action: 'text_question'
        });

        return missing;
    }


    // LIGHT
    if (
        equipment.includes('light') &&
        !p.lightDetails &&
        !isDeferred(evaluationState, 'lightDetails')
    ) {

        missing.push({
            field: 'lightDetails',
            action: 'text_question'
        });

        return missing;
    }


    // LIGHT FIXTURES
    if (
        equipment.includes('light') &&
        !p.lightFixtures &&
        !isDeferred(evaluationState, 'lightFixtures')
    ) {

        missing.push({
            field: 'lightFixtures',
            action: 'ask_light_fixtures'
        });

        return missing;
    }


    // LED
    // Количество и размеры уточняем, если клиент их ещё не назвал.
    // Если клиент прямо сообщил, что размеры пока неизвестны или решение
    // оставляет специалистам MLK, фиксируем это как отложенное уточнение.
    const ledDimensionsExplicitlyDeferred =
        explicitlyUnknownDimensions(p.ledDetails) ||
        /размеры LED-экрана пока неизвестны|размеры.{0,30}(?:неизвестны|не знаю|уточним позже|определим позже)/i.test(String(evaluationState.deferredFields.ledDetails || ''));

    if (
        equipment.includes('led') &&
        !isDeferred(evaluationState, 'ledDetails') &&
        (!p.ledDetails || ((!hasExplicitDimensions(p.ledDetails) || !hasLedQuantity(p.ledDetails)) && !ledDimensionsExplicitlyDeferred))
    ) {

        missing.push({
            field: 'ledDetails',
            action: 'text_question'
        });

        return missing;
    }


    if (
        equipment.includes('led') &&
        !p.ledContent &&
        !isDeferred(evaluationState, 'ledContent')
    ) {

        missing.push({
            field: 'ledContent',
            action: 'text_question'
        });

        return missing;
    }


    if (
        equipment.includes('led') &&
        !p.ledSuspension &&
        !isDeferred(evaluationState, 'ledSuspension')
    ) {

        missing.push({
            field: 'ledSuspension',
            action: 'text_question'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 12. MOUNT
    // --------------------------------------------------------

    if (!p.mount && !isDeferred(evaluationState, 'mount')) {

        missing.push({
            field: 'mount',
            action: 'ask_mount'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 13. MOUNT TIME
    // --------------------------------------------------------

    if (
        p.mount === 'night' &&
        !p.mountTime &&
        !isDeferred(evaluationState, 'mountTime')
    ) {

        missing.push({
            field: 'mountTime',
            action: 'text_question'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 14. DEMOUNT
    // --------------------------------------------------------

    if (!p.demount && !isDeferred(evaluationState, 'demount')) {

        missing.push({
            field: 'demount',
            action: 'ask_demount'
        });

        return missing;
    }


    // --------------------------------------------------------
    // 15. DEMOUNT TIME
    // --------------------------------------------------------

    if (
        p.demount === 'deadline' &&
        !p.demountTime &&
        !isDeferred(evaluationState, 'demountTime')
    ) {

        missing.push({
            field: 'demountTime',
            action: 'text_question'
        });

        return missing;
    }


    // Дополнительные услуги и особые условия фиксируем, если клиент упоминает их сам.
    // Отдельные финальные вопросы по этим темам намеренно не задаём.

    return missing;
}


// ============================================================
// OPTIONAL STEPS (после обязательной квалификации)
// ============================================================
// Бюджет, «что-то добавить?» и контакты — необязательные вопросы.
// Клиент всегда может их пропустить.

const OPTIONAL_STEPS = ['budget', 'extra', 'contacts'];

const OPTIONAL_QUESTIONS = {
    budget: 'Если у вас есть ориентир по бюджету, напишите его. Это необязательно: можно «пропустить».',
    extra: 'Хотите что-то добавить к заявке? Например, особые пожелания или важные детали. Если добавить нечего, можно «пропустить».',
    contacts: 'И последнее, тоже необязательно: оставьте телефон и название компании, если хотите, чтобы менеджер мог связаться с вами не только в Telegram. Можно «пропустить».'
};


function getOptionalQuestion(state, step) {
    if (step !== 'contacts') return OPTIONAL_QUESTIONS[step] || '';
    const phone = String(state?.client?.contacts || '').trim();
    const company = String(state?.client?.company || '').trim();
    if (phone && !company) return `У меня сохранён ваш телефон: ${phone}. Название компании можете указать сейчас или пропустить.`;
    if (company && !phone) return `У меня сохранено название компании: ${company}. Укажите телефон для связи или пропустите этот пункт.`;
    if (phone || company) {
        const saved = [company ? `компания: ${company}` : '', phone ? `телефон: ${phone}` : ''].filter(Boolean).join('; ');
        return `У меня уже сохранены ваши контактные данные (${saved}). Они актуальны? Если нужно что-то изменить, напишите новые данные. Можно «пропустить».`;
    }
    return OPTIONAL_QUESTIONS.contacts;
}

function ensureOptional(state) {
    ensureStateExtras(state);
    return state.optional;
}

function getPendingOptionalStep(state) {
    if (calculateMissing(state).length) return null;
    const optional = ensureOptional(state);
    return OPTIONAL_STEPS.find(step => optional[step] !== 'done' && optional[step] !== 'skipped') || null;
}

function isApplicationComplete(state) {
    return calculateMissing(state).length === 0 && !getPendingOptionalStep(state);
}

function makeButtonsAction(tag, buttons) {
    return { type: 'quick_reply', tag, buttons };
}

function getConfirmActions() {
    return [
        makeButtonsAction('confirm_application', [
            { text: '✅ Подтвердить', value: 'yes' },
            { text: '✏️ Исправить', value: 'edit' }
        ])
    ];
}

function getEditBlockActions() {
    return [
        makeButtonsAction('edit_block', [
            ...Object.entries(EDIT_BLOCKS).map(([value, block]) => ({ text: block.label, value })),
            { text: '← Назад', value: 'back' }
        ])
    ];
}

function getOptionalSkipActions(step) {
    return [makeButtonsAction('optional_skip', [{ text: 'Пропустить', value: step }])];
}

// ============================================================
// GET NEXT ACTION
// ============================================================

function getNextAction(state) {

    const missing =
        calculateMissing(state);

    if (!missing.length) {

        return {
            type: 'summary'
        };
    }


    const first =
        missing[0];


    if (
        first.action ===
        'ask_format'
    ) {

        return {
            type: 'quick_reply',
            tag: 'ask_format'
        };
    }


    if (
        first.action ===
        'ask_level'
    ) {

        return {
            type: 'quick_reply',
            tag: 'ask_level'
        };
    }


    if (
        first.action ===
        'ask_guest_count'
    ) {

        return {
            type: 'text_question',
            field: 'guestCount'
        };
    }


    if (
        first.action ===
        'ask_personnel'
    ) {

        return {
            type: 'quick_reply',
            tag: 'ask_personnel'
        };
    }


    if (
        first.action ===
        'ask_place'
    ) {

        return {
            type: 'quick_reply',
            tag: 'ask_place'
        };
    }


    if (
        first.action ===
        'ask_lift'
    ) {

        return {
            type: 'quick_reply',
            tag: 'ask_lift'
        };
    }


    if (
        first.action ===
        'ask_equipment'
    ) {

        return {
            type: 'quick_reply',
            tag: 'ask_equipment'
        };
    }


    if (
        first.action ===
        'ask_sound_rider'
    ) {

        return {
            type: 'quick_reply',
            tag: 'ask_sound_rider'
        };
    }


    if (
        first.action ===
        'ask_light_fixtures'
    ) {

        return {
            type: 'quick_reply',
            tag: 'ask_light_fixtures'
        };
    }


    if (
        first.action ===
        'ask_mount'
    ) {

        return {
            type: 'quick_reply',
            tag: 'ask_mount'
        };
    }


    if (
        first.action ===
        'ask_demount'
    ) {

        return {
            type: 'quick_reply',
            tag: 'ask_demount'
        };
    }


    if (first.action === 'ask_days') {

        return makeButtonsAction('ask_days', [
            { text: 'Один день', value: 'one_day' },
            { text: 'Несколько дней', value: 'multi_day' }
        ]);
    }


    if (first.action === 'ask_ready_choice') {

        return makeButtonsAction('ask_ready_choice', [
            { text: 'В день мероприятия', value: 'event_day' },
            { text: 'За день до', value: 'day_before' },
            { text: 'Раньше / другая дата', value: 'earlier' }
        ]);
    }


    // --------------------------------------------------------
    // CALENDAR
    // --------------------------------------------------------

    if (
        first.action ===
        'ask_date_start'
    ) {

        return {
            type: 'calendar',
            tag: 'ask_date_start'
        };
    }


    if (
        first.action ===
        'ask_date_end'
    ) {

        return {
            type: 'calendar',
            tag: 'ask_date_end'
        };
    }


    if (first.action === 'confirm_ready_date_after_event_move') {
        return { type: 'text_question', field: 'readyDate' };
    }

    if (
        first.action ===
        'ask_ready_date'
    ) {

        return {
            type: 'calendar',
            tag: 'ask_ready_date'
        };
    }


    return {
        type: 'text_question',
        field: first.field
    };
}


// ============================================================
// GET ACTIONS
// ============================================================
//
// Возвращает одно следующее действие,
// определённое Sales Engine.
//
// Порядок вопросов контролируется calculateMissing().
//

function getActions(state) {

    const missing =
        calculateMissing(state);

    if (!missing.length) {
        return [];
    }

    const next =
        getNextAction(state);

    if (
        next.type === 'summary'
    ) {
        return [];
    }

    if (state.lastAction !== 'ask_light_fixtures_yes') {
        state.lastAction =
            missing[0]?.action || null;
    }

    return [next];
}


// ============================================================
// DEEPSEEK REQUEST
// ============================================================

const DEEPSEEK_TIMEOUT_MS = Number(process.env.DEEPSEEK_TIMEOUT_MS) || 30000;
const DEEPSEEK_RETRIES = Number.isFinite(Number(process.env.DEEPSEEK_RETRIES))
    ? Number(process.env.DEEPSEEK_RETRIES)
    : 1;

// Если DeepSeek только что не отвечал, следующие запросы этого же сообщения
// не должны снова ждать полный таймаут с повторами.
let deepseekLastFailureAt = 0;
const DEEPSEEK_DEGRADED_WINDOW_MS = 30000;
const DEEPSEEK_DEGRADED_TIMEOUT_MS = 8000;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function callDeepSeek(
    messages,
    options = {}
) {

    if (!DEEPSEEK_API_KEY) {

        throw new Error(
            'DEEPSEEK_API_KEY не задан.'
        );
    }

    const body = {
        model: options.model || DEEPSEEK_MODEL,
        messages,
        stream: false,
        temperature: options.temperature ?? 0.2,
        max_tokens: options.max_tokens || 1200
    };

    // Для служебных запросов (извлечение данных, intent) просим строго JSON.
    if (options.json) {
        body.response_format = { type: 'json_object' };
    }

    const degraded = Date.now() - deepseekLastFailureAt < DEEPSEEK_DEGRADED_WINDOW_MS;
    const maxAttempts = degraded ? 1 : 1 + Math.max(0, options.retries ?? DEEPSEEK_RETRIES);
    const baseTimeout = options.timeoutMs || DEEPSEEK_TIMEOUT_MS;
    const timeoutMs = degraded ? Math.min(baseTimeout, DEEPSEEK_DEGRADED_TIMEOUT_MS) : baseTimeout;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {

            const response = await fetch(
                DEEPSEEK_URL,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${DEEPSEEK_API_KEY}`
                    },
                    body: JSON.stringify(body),
                    signal: controller.signal
                }
            );

            if (!response.ok) {

                const raw = await response.text();
                const error = new Error(
                    `DeepSeek HTTP ${response.status}: ${raw.slice(0, 1000)}`
                );
                // 429 и 5xx имеет смысл повторить, остальные ошибки — нет.
                error.retryable = response.status === 429 || response.status >= 500;
                throw error;
            }

            const data = await response.json();

            if (data.error) {

                const error = new Error(
                    `DeepSeek API error: ${data.error.message || JSON.stringify(data.error)}`
                );
                error.retryable = false;
                throw error;
            }

            const content = data?.choices?.[0]?.message?.content;
            const finishReason = data?.choices?.[0]?.finish_reason || null;

            if (!content) {

                const error = new Error('DeepSeek вернул пустой ответ.');
                error.retryable = true;
                throw error;
            }

            const cleanContent = String(content).trim();
            deepseekLastFailureAt = 0;
            return options.returnMeta ? { content: cleanContent, finishReason } : cleanContent;

        } catch (error) {

            if (error && error.name === 'AbortError') {
                error = new Error(`DeepSeek не ответил за ${Math.round(timeoutMs / 1000)} с.`);
                error.retryable = true;
            }

            const networkError = error && (error.name === 'TypeError' || error.name === 'SyntaxError');
            lastError = error;

            if (!(error.retryable || networkError) || attempt >= maxAttempts) {
                if (error.retryable || networkError) deepseekLastFailureAt = Date.now();
                throw error;
            }

            console.warn(`⚠️ DeepSeek: попытка ${attempt}/${maxAttempts} не удалась (${error.message}). Повтор.`);
            await sleep(600 * attempt);

        } finally {

            clearTimeout(timer);
        }
    }

    throw lastError || new Error('DeepSeek: неизвестная ошибка.');
}


// ============================================================
// PARSE JSON FROM AI
// ============================================================

function extractJSON(text) {

    if (!text) {
        return null;
    }


    // 1. ```json ... ```
    const fenced =
        text.match(
            /```json\s*([\s\S]*?)\s*```/i
        );

    if (fenced) {

        try {
            return JSON.parse(
                fenced[1]
            );
        } catch (_) {}
    }


    // 2. Находим первый JSON object
    const firstBrace =
        text.indexOf('{');

    const lastBrace =
        text.lastIndexOf('}');


    if (
        firstBrace !== -1 &&
        lastBrace !== -1 &&
        lastBrace > firstBrace
    ) {

        const candidate =
            text.slice(
                firstBrace,
                lastBrace + 1
            );

        try {
            return JSON.parse(
                candidate
            );
        } catch (_) {}
    }


    return null;
}


// ============================================================
// DEEPSEEK EXTRACTION
// ============================================================

function getTodayInfo() {
    const now = new Date();
    const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Minsk', year: 'numeric', month: 'numeric', day: 'numeric' }).format(now);
    const weekday = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Minsk', weekday: 'long' }).format(now);
    const [y, m, d] = iso.split('-');
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')} (${weekday})`;
}

function getLastAssistantMessage(state) {
    const history = state.history || [];
    for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].role === 'assistant') return String(history[i].content || '').slice(0, 600);
    }
    return '';
}

const EDIT_BLOCKS = {
    dates: {
        label: 'Даты и время',
        fields: 'dateStart, dateEnd, readyDate, additionalPeriods',
        prompt: 'Напишите, что нужно изменить в основном периоде, готовности или дополнительных периодах аренды.'
    },
    venue: {
        label: 'Площадка',
        fields: 'location, place, floor, lift, liftDimensions',
        prompt: 'Напишите, что нужно изменить по площадке: адрес, улица или помещение, этаж, лифт.'
    },
    equipment: {
        label: 'Оборудование',
        fields: 'equipment, stageDetails, stageSurface, soundDetails, soundRider, backline, lightDetails, lightFixtures, ledDetails, ledContent, ledSuspension, additionalPeriods',
        prompt: 'Напишите, что нужно изменить по оборудованию основного периода или по оборудованию в дополнительных периодах аренды.'
    },
    service: {
        label: 'Персонал и монтаж',
        fields: 'personnel, personnelDetails, mount, mountTime, demount, demountTime',
        prompt: 'Напишите, что нужно изменить по персоналу, монтажу или демонтажу.'
    },
    other: {
        label: 'Другое',
        fields: 'eventType, eventName, eventLevel, guestCount, budget, additionalInfo, specialConditions',
        prompt: 'Напишите, что нужно изменить: формат мероприятия, количество гостей, бюджет или другие детали.'
    }
};

async function extractClientData(
    state,
    userText,
    hint = {}
) {

    const system = `
Ты — аналитический слой AI-консультанта MLK.

Твоя задача — НЕ вести диалог и НЕ задавать вопросы.

Твоя задача — только определить, какую информацию о клиенте
и проекте он сообщил в последнем сообщении.

Если клиент назвал компанию, организацию или бренд, сохрани его только в client.company.
Название мероприятия сохраняй отдельно в project.eventName. Не подменяй одно другим.

Верни ТОЛЬКО JSON.

Разрешённые значения:

eventType:
- concerts
- conferences
- corporate
- exhibitions
- sports

eventLevel:
- standard
- high
- highest

place:
- outdoor
- indoor
- covered

lift:
- has_lift
- passenger_lift
- stairs
- unknown

personnel:
- management
- duty_technician
- installation_dismantling
- other

mount:
- any
- night

demount:
- any
- deadline
- after_event

ВАЖНО ПО МОНТАЖУ И ДЕМОНТАЖУ:

Упоминание клиентом слов «монтаж», «демонтаж»,
«нужен монтаж», «нужен демонтаж» или «монтаж-демонтаж»
САМО ПО СЕБЕ НЕ означает, что поле mount или demount заполнено.

Поле mount можно заполнять ТОЛЬКО если клиент явно
сообщил условия или время монтажа.

Поле demount можно заполнять ТОЛЬКО если клиент явно
сообщил условия или время демонтажа.

Если клиент сказал только «нужен монтаж и демонтаж» —
не заполняй mount и demount.

Если клиент сказал «в любое время» без указания,
относится ли это к монтажу или демонтажу,
не заполняй одновременно оба поля.

equipment:
- sound
- led
- light
- stage
- all

ДОПОЛНИТЕЛЬНЫЕ ПЕРИОДЫ АРЕНДЫ — КРИТИЧЕСКИ ВАЖНО:
- Основной период — тот, у которого самая ранняя дата начала. Он записывается в dateStart/dateEnd.
- Если из-за нового/исправленного периода основной период меняется, верни equipment и технические поля именно для нового основного периода; прежний комплект перенеси в additionalPeriods только если клиент по-прежнему заказывает его на прежние даты.
- equipment и технические поля основного project описывают оборудование, нужное в основном периоде.
- Категории equipment и additionalPeriods ограничены основными направлениями MLK: sound, led, light, stage. Не добавляй туда отдельные приборы/компоненты из парка (например, дым-машины, генераторы эффектов, вентиляторы, коммутацию и т. п.).
- Если клиент спрашивает о наличии или характеристиках отдельного компонента из парка, это само по себе не означает, что он хочет включить его в заявку. Не записывай такой вопрос в project.
- Если клиент явно просит включить отдельный компонент в предложение, сохрани его название и пожелание в project.additionalInfo. Не создавай для него категорию equipment и не добавляй отдельные вопросы квалификации.
- Если клиент только интересуется компонентом, ответь по данным портфолио/промпта; в project.additionalInfo ничего не добавляй.
- Если клиент явно просит включить компонент в предложение, но одновременно сообщает основные категории оборудования, не смешивай компонент с equipment: основные категории остаются только sound, led, light, stage.
- Если конкретное основное оборудование нужно только в отдельные даты/диапазоны (даже внутри основного периода), укажи его в project.additionalPeriods.
- Если в другой период нужен весь комплект основного периода плюс дополнительное оборудование, перечисли в дополнительном периоде весь комплект.
- Если оборудование требуется и в основном, и в дополнительном периоде, оно должно присутствовать в обоих наборах.
- Для каждого дополнительного периода укажи dateStart, dateEnd и equipment — массив объектов {category, details}. category только sound, led, light или stage.
- Если дополнительный период уже есть в currentProject и клиент его не меняет, сохрани его в полном массиве additionalPeriods без изменений.
- Если клиент исправляет срок/состав конкретного дополнительного периода, верни обновлённый полный массив без устаревшей версии.
- Не создавай дополнительный период только из-за того, что клиент повторил дату основного периода без отдельной привязки оборудования.
- Не выдумывай время монтажа/демонтажа/готовности для дополнительных периодов. Сохраняй время только если клиент явно его назвал.
- Если даты периодов пересекаются или оборудование нельзя однозначно привязать к периоду, не угадывай: сохрани явно известное и оставь неоднозначность в note.

Если поле в последнем сообщении НЕ было указано — НЕ включай его в JSON.
ИСКЛЮЧЕНИЕ: если клиент изменил дополнительный период, верни полный актуальный массив additionalPeriods с учётом currentProject; если дополнительных периодов больше нет, верни пустой массив []. Если дополнительных периодов не касались — поле можно не включать.

Если клиент явно сказал, что не знает значение,
можно использовать "unknown".

Если клиент явно ответил "нет", "не требуется", "не нужно",
"не нужен", "не нужна", "не нужны", "не надо" или смысловой
эквивалент для текстового поля, сохрани это как значение
"not_required". Не оставляй такие ответы пустыми.
ВАЖНОЕ ИСКЛЮЧЕНИЕ: ответ «отдельных требований к световым приборам нет»
означает отсутствие специальных требований к типу/количеству, а НЕ то,
что световые приборы не нужны. Сохраняй смысл именно так.

Если клиент исправляет ранее сказанное значение —
верни новое значение.

Если клиент сообщает технические детали оборудования,
распредели их по соответствующим полям:

stageDetails — тип и размеры сценических конструкций,
крыша, боковые уши, подиум, пультовая, фермы и другие конструкции.

stageSurface — поверхность установки сценических конструкций:
плитка, асфальт, грунт, трава и т. п.

soundDetails — группы, коллективы, артисты, ведущие,
спикеры, солисты, живые группы, оркестры, кавер-бэнды,
фонограммы и другие сведения о звуковом обеспечении.

backline — информация о необходимости или составе бэклайна:
мониторы, барабаны, комбо, инструменты и т. п.

soundRider — информация из звукового райдера,
если клиент её сообщил или описал.

lightDetails — задачи по свету:
подсветка сцены, атмосфера, аплайтинг и т. п.

lightFixtures — требования к типу и количеству световых приборов,
если клиент их сообщил.

ledDetails — тип, размеры и количество LED-экранов.
ВАЖНО: размер экрана (например, «экран 3×2 м») — это именно размер,
а не расположение. Никогда не называй размеры «расположением» и не записывай
их в качестве места установки. Если клиент после этого отвечает коротко
«3 на 3», «4×2» и т. п. на уточнение размеров, считай это исправлением размера:
замени старые габариты новыми, не добавляй их как отдельное уточнение.
Если клиент назвал один экран, сохраняй количество 1.

ledContent — информация о том, что планируется транслировать
на LED-экраны.

ledSuspension — возможность подвеса оборудования
или необходимость напольной конструкции.

additionalServices — дополнительные услуги,
спецэффекты, видеотрансляции, выполнение райдера
и другие дополнительные работы.

specialConditions — особые условия:
ночной монтаж/демонтаж, ограничения по въезду,
пропуска, допуски, условия оплаты, требования к документам
и т. п.

Не переноси информацию между этими полями без основания.
Если клиент сообщил конкретную информацию — сохрани её
в наиболее соответствующем поле.

Структура:

{
  "client": {
    "name": "...",
    "company": "..."
  },
  "project": {
    "eventType": "...",
    "eventLevel": "...",
    "guestCount": 0,
    "dateStart": "YYYY-MM-DD HH:mm",
    "dateEnd": "YYYY-MM-DD HH:mm",
    "readyDate": "YYYY-MM-DD HH:mm",
    "location": "...",
    "place": "...",
    "floor": 3,
    "lift": "...",
    "liftDimensions": "...",
    "equipment": [],
    "equipmentDetails": "...",

    "stageDetails": "...",
    "stageSurface": "...",

    "soundDetails": "...",
    "backline": "...",
    "soundRider": "...",

    "lightDetails": "...",
    "lightFixtures": "...",

    "ledDetails": "...",
    "ledContent": "...",
    "ledSuspension": "...",

    "personnel": "...",
    "personnelDetails": "...",

    "mount": "...",
    "mountTime": "...",

    "demount": "...",
    "demountTime": "...",

    "additionalServices": "...",
    "specialConditions": "...",
    "budget": "...",
    "eventName": "...",
    "additionalPeriods": [
      { "dateStart": "YYYY-MM-DD", "dateEnd": "YYYY-MM-DD", "equipment": [
        { "category": "led", "details": "Экран 10×3 м" }
      ], "note": "" }
    ],

    "clientRequest": "...",
    "additionalInfo": "..."
  }
}

Важно:

- Не додумывай.
- Не утверждай, что старая/предыдущая заявка сохранена в системе,
  доступна для восстановления или что ты можешь переключиться на неё.
  В системе хранится только одна текущая запись Sales Engine.
  История переписки может содержать сведения о прошлой заявке, но это
  не означает, что её состояние можно восстановить.
- Не извлекай информацию из старой истории, если её нет
  в последнем сообщении.
- Не меняй значения только потому, что они кажутся логичными.
- Различай даты мероприятия, монтажа, готовности оборудования и демонтажа. Дата монтажа никогда не является датой окончания мероприятия; дата демонтажа никогда не является датой окончания мероприятия.
- dateStart/dateEnd описывают только само мероприятие или репетицию. Не заполняй их первой и второй датами из сообщения по порядку упоминания, если рядом с датами указаны разные процессы.
- Если клиент явно назвал одну дату мероприятия, а остальные даты относятся к монтажу, готовности или демонтажу, используй эту одну дату и для dateStart, и для dateEnd, пока клиент не сообщил, что мероприятие длится несколько дней.
- Если клиент явно назвал диапазон дат самого мероприятия («с 15 по 16 сентября»), используй его как dateStart/dateEnd. Не включай в диапазон даты монтажа и демонтажа.
- Если время начала и окончания мероприятия указано отдельно, без повторения даты, привязывай оба времени к уже установленной дате мероприятия, если клиент не указал другую дату.
- Если клиент исправляет дату мероприятия, обновляй dateStart/dateEnd и сохраняй ранее сообщённые даты монтажа, готовности и демонтажа без переноса между полями.
- Если клиент сообщил дату и время, сохраняй и дату, и время.
- Не отбрасывай время.
- Используй формат YYYY-MM-DD HH:mm, если дата и время однозначно понятны.
- Если клиент сообщил только дату без времени, сохрани известную дату, но не придумывай время.

КОНТЕКСТ ДИАЛОГА (приходит вместе с сообщением):

- expectedField — поле, о котором бот только что спрашивал клиента.
  Короткие ответы («да», «нет», «3 на 3», «ночью», «к 18», «в субботу»)
  трактуй как ответ на этот вопрос и записывай в expectedField
  (или в связанные с ним поля). Если expectedField равен null —
  опирайся только на явно названные факты.
- lastAssistantQuestion — последний вопрос или сообщение бота.
- today — сегодняшняя дата. Относительные даты («завтра», «в субботу»,
  «через две недели», «в следующую пятницу») вычисляй от today
  и всегда возвращай полную дату YYYY-MM-DD.
- editBlock — если задан, клиент исправляет данные из этого блока
  (в editBlockFields перечислены его поля): записывай новые значения
  именно в эти поля и не трогай остальные.
- Если сообщение клиента содержит только вопрос/просьбу и не содержит
  фактов о проекте, верни пустой project: {}.
- Если вопрос или просьба сопровождаются конкретными сведениями о проекте,
  извлеки все эти сведения. Не позволяй вопросительной форме сообщения
  подавлять извлечение фактов.
- Не записывай в поля текст вопроса клиента.
- additionalInfo — только дополнительные пожелания и особые условия клиента. Не пересказывай сюда основной запрос, уже отражённый в полях заявки. Сюда также записывай отдельные компоненты из парка MLK (например, дым-машину), только если клиент явно попросил включить их в коммерческое предложение. Вопрос о наличии/характеристиках компонента без просьбы добавить его в предложение не записывай. Такие компоненты не являются отдельными категориями аренды и не входят в project.equipment или project.additionalPeriods. Сохраняй ранее указанные пожелания, если клиент их не отменял и не заменял.
- Если клиент предлагает проектор вместо LED-экрана или рассматривает проектор как вариант, НЕ добавляй проектор в project.equipment и НЕ удаляй уже выбранный LED. Проекторы не входят в услуги MLK. Сохрани сам факт такого пожелания/рассмотрения в project.additionalInfo, чтобы менеджер видел контекст; не представляй проектор как доступную услугу.
- eventName — только собственное название мероприятия/проекта, если клиент его явно назвал.
  Название компании, организации или бренда записывай только в client.company. Не дублируй компанию в eventName.
`;


    const context = {
        currentProject:
            (state.client?.company && state.project?.eventName === state.client.company)
                ? { ...state.project, eventName: null }
                : state.project,

        currentClient:
            state.client,

        expectedField:
            hint.expectedField || null,

        lastAssistantQuestion:
            getLastAssistantMessage(state),

        today:
            getTodayInfo(),

        editBlock:
            hint.editBlock || null,

        editBlockFields:
            hint.editBlock && EDIT_BLOCKS[hint.editBlock]
                ? EDIT_BLOCKS[hint.editBlock].fields
                : null,

        userMessage:
            userText
    };


    const messages = [

        {
            role: 'system',
            content: system
        },

        {
            role: 'user',
            content:
                JSON.stringify(
                    context,
                    null,
                    2
                )
        }

    ];


    const raw =
        await callDeepSeek(
            messages,
            {
                temperature: 0,
                max_tokens: 1000,
                json: true
            }
        );


    const parsed =
        extractJSON(raw);


    if (!parsed) {

        console.warn(
            '⚠️ Sales Engine: DeepSeek не вернул JSON:',
            raw
        );

        return {};
    }


    return normalizeExtractedData(
        parsed,
        userText
    );
}


// ============================================================
// INTENT DETECTION
// ============================================================

async function detectIntent(
    state,
    userText
) {

    // Такие реплики — продолжение разговора, а не новый ответ на поле заявки.
    if (/^(?:а\s*)?(?:можно|можно ли|разрешите)\s+(?:(?:ещё|еще)\s+)?(?:задать|спросить)\s+(?:(?:ещё|еще)\s+)?вопрос\??$/i.test(String(userText || '').trim()) ||
        /^(?:а\s*)?(?:можно|можно ли)\s+(?:(?:ещё|еще)\s+)?вопрос(?:\s+(?:задать|спросить))?\??$/i.test(String(userText || '').trim())) {
        return 'question';
    }

    const system = `
Определи намерение последнего сообщения клиента
в контексте диалога с консультантом MLK.

Верни ТОЛЬКО JSON:

{
  "intent": "..."
}

Разрешённые значения:

- qualification
- question
- equipment_question
- portfolio_question
- objection
- manager_request
- greeting
- correction
- out_of_scope
- other

Правила:

qualification —
клиент сообщает данные проекта.

question —
клиент задаёт общий вопрос.

equipment_question —
вопрос про оборудование, технические возможности,
комплектацию.

portfolio_question —
вопрос о реализованных проектах MLK.

objection —
сомнение, возражение, недоверие.

manager_request —
клиент прямо просит менеджера / человека.

correction —
клиент исправляет ранее сообщённые данные.

out_of_scope —
сообщение не относится к техническому оснащению,
подготовке, организации или сопровождению мероприятия
и не связано с заявкой клиента в MLK.

greeting —
приветствие без содержательной информации.

other —
если ничего выше не подходит.

Если сообщение относится к посторонней теме
(например, политика, личные советы, развлечения,
новости, бытовые вопросы и т. п.) —
используй out_of_scope.

Если сообщение связано с мероприятием MLK,
его техническим оснащением, оборудованием,
подготовкой заявки, площадкой, монтажом,
демонтажом, персоналом, техническими требованиями
или портфолио MLK — не используй out_of_scope.

Не додумывай.
`;


    const messages = [

        {
            role: 'system',
            content: system
        },

        {
            role: 'user',
            content:
                JSON.stringify({
                    project:
                        state.project,

                    history:
                        state.history.slice(
                            -10
                        ),

                    message:
                        userText
                })
        }

    ];


    try {

        const raw =
            await callDeepSeek(
                messages,
                {
                    temperature: 0,
                    max_tokens: 100,
                    json: true
                }
            );


        const parsed =
            extractJSON(raw);


        if (
            parsed &&
            parsed.intent
        ) {
            return String(
                parsed.intent
            );
        }

    } catch (error) {

        console.warn(
            '⚠️ Ошибка определения intent:',
            error.message
        );
    }


    return 'other';
}


// ============================================================
// BUILD AI CONTEXT
// ============================================================

function buildPersonnelPromptText() {
    return 'Когда клиент спрашивает, что входит в варианты персонала или обслуживания, отвечай ДОСЛОВНО следующим текстом, без перефразирования, без своих списков и без markdown:\n\n' +
        PERSONNEL_OPTION_TEXTS.map((option, index) => `${index + 1}. ${option.title}\n${option.body}`).join('\n\n');
}

function buildSalesContext(
    state
) {

    return {

        client: state.client,

        project: state.project,

        intent: state.intent,

        missing: state.missing,

        stage: state.stage,

        history:
            state.history.slice(
                -MAX_HISTORY
            )

    };
}


// ============================================================
// BUILD CONTROLLED QUESTION
// ============================================================
//
// Здесь JS определяет, ЧТО спрашивать.
//
// DeepSeek определяет только КАК это сформулировать.
//

function buildControlledQuestion(
    state
) {

    const missing =
        calculateMissing(state);

    if (!missing.length) {
        const optionalStep = getPendingOptionalStep(state);
        return optionalStep ? getOptionalQuestion(state, optionalStep) : null;
    }


    const first =
        missing[0];


    switch (first.field) {

        case 'eventDays':
            return 'Мероприятие пройдёт в один день или продлится несколько дней?';

        case 'city':
            return 'В каком городе находится площадка?';

        case 'eventTimes': {
            const startLabel = formatDateForQuestion(state.project.dateStart);
            const endLabel = formatDateForQuestion(state.project.dateEnd);
            const sameDay = startLabel && startLabel === endLabel;
            const when = sameDay
                ? ` ${startLabel}`
                : `${startLabel ? ` ${startLabel}` : ''}${endLabel ? ` и во сколько закончится ${endLabel}` : ''}`;
            if (sameDay) {
                return `Во сколько начнётся мероприятие${when} и во сколько закончится? Можно одним сообщением, например: «с 18:00 до 23:00».`;
            }
            return `Во сколько начнётся мероприятие${when}? Можно одним сообщением, например: «в первый день с 18:00, в последний до 23:00».`;
        }

        case 'eventType':
            return [
                'Подскажите, пожалуйста, какой у вас формат мероприятия?',
                '',
                '• Концерты и фестивали — open air, городские праздники, гастрольные туры, сольные выступления, шоу-программы.',
                '• Конференции, презентации и TV-проекты — бизнес-форумы, презентации продуктов, пресс-конференции, саммиты, конгрессы, семинары, кинофестивали, премии и телевизионные программы.',
                '• Корпоративы и торжества — юбилеи, тимбилдинги, свадьбы, выездные мероприятия, награждения, открытия магазинов и заведений.',
                '• Выставки — промо-акции, стенды компаний, презентационные и конференц-зоны.',
                '• Спортивные мероприятия — матчи, турниры, спартакиады, спортивные праздники и марафоны.',
                '',
                'Выберите наиболее подходящий вариант или опишите мероприятие своими словами.'
            ].join('\n');

        case 'eventLevel':
            return [
                'Какой уровень технических требований у мероприятия?',
                '',
                `• ${LEVELS.standard.label} — ${LEVELS.standard.description}.`,
                `• ${LEVELS.high.label} — ${LEVELS.high.description}.`,
                `• ${LEVELS.highest.label} — мероприятия с высшими должностными лицами, масштабные и международные.`,
                '',
                'Выберите наиболее подходящий вариант.'
            ].join('\n');

        case 'guestCount':
            return 'Подскажите, пожалуйста, ориентировочное количество гостей.';

        case 'personnel':
            return 'Какой персонал вам нужен на мероприятии?';

        case 'personnelDetails':
            return 'Уточните, пожалуйста, какой именно персонал вам требуется.';

        case 'dateStartTime':
            return `Во сколько начнётся мероприятие${formatDateForQuestion(state.project.dateStart) ? ` ${formatDateForQuestion(state.project.dateStart)}` : ''}?`;

        case 'dateEndTime':
            return `Во сколько закончится мероприятие${formatDateForQuestion(state.project.dateEnd) ? ` ${formatDateForQuestion(state.project.dateEnd)}` : ''}?`;

        case 'readyDateTime':
            return `К какому времени оборудование должно быть полностью готово${formatDateForQuestion(state.project.readyDate) ? ` (${formatDateForQuestion(state.project.readyDate)})` : ''}?`;

        case 'dateConflict':
            return 'Похоже, дата окончания указана раньше даты начала. Проверьте, пожалуйста, даты начала и окончания и напишите корректный вариант.';

        case 'dateStart':
            return 'Выберите дату начала мероприятия/репетиции.';

        case 'dateEnd':
            if (isDeferred(state, 'dateEnd') && /(?:несколько вариантов|назвал несколько вариантов|либо|\bили\b)/i.test(String(state.deferredFields.dateEnd || ''))) {
                return 'Вы назвали несколько возможных дат окончания. Какую дату считать окончательной? Напишите, пожалуйста, один точный день.';
            }
            return 'Выберите дату окончания мероприятия.';

        case 'readyDate':
            if (isDeferred(state, 'readyDate') && /После переноса мероприятия/.test(String(state.deferredFields.readyDate || ''))) {
                return `Вы перенесли мероприятие на ${formatDateForQuestion(state.project.dateStart) || state.project.dateStart}. Ранее готовность оборудования была указана на ${formatDateForQuestion(state.project.readyDate) || state.project.readyDate}. Оставить готовность на прежнюю дату или перенести её на новую дату мероприятия?`;
            }
            if (isDeferred(state, 'readyDate') && /позже начала мероприятия|начинается .*нужно уточнить дату и время готовности/i.test(String(state.deferredFields.readyDate || ''))) {
                return `Дата готовности оборудования (${String(state.deferredFields.readyDate).match(/Указана готовность ([^,]+)/i)?.[1] || 'указанная ранее'}) позже начала мероприятия (${formatDateForQuestion(state.project.dateStart) || state.project.dateStart}). Оборудование должно быть готово до начала. Уточните, пожалуйста, правильную дату и время готовности.`;
            }
            if (first.action === 'ask_ready_choice') {
                return 'Когда оборудование должно быть полностью готово? Выберите вариант или напишите дату и время.';
            }
            return 'Выберите дату, к которой оборудование должно быть полностью готово.';

        case 'location':
            return 'Подскажите, пожалуйста, адрес площадки и город.';

        case 'place':
            return 'Мероприятие будет проходить на улице или в помещении?';

        case 'floor':
            return 'На каком этаже находится площадка?';

        case 'lift':
            return 'Есть ли на площадке грузовой лифт?';

        case 'liftDimensions':
            return 'Подскажите, пожалуйста, размеры грузового лифта.';

        case 'equipment':
            if (state.pendingEquipmentReplacement) {
                return 'Понял. Какое оборудование должно быть вместо текущего комплекта? Перечислите, пожалуйста, что должно войти в новый комплект.';
            }
            return 'Какое оборудование вам необходимо?';

        case 'stageDetails':
            return 'Укажите, пожалуйста, тип и размеры сценических конструкций. Например: конструкция крыши, боковые уши, подиум, пультовая, фермы и другие конструкции.';

        case 'stageDims':
            return `Какие размеры у конструкции «${String(state.project.stageDetails || 'сценические конструкции').replace(/[.!]+$/, '')}»? Если пока неизвестны — так и напишите.`;

        case 'stageSurface':
            return 'Укажите, пожалуйста, поверхность установки конструкций: плитка, асфальт, грунт, трава и т. д.';

        case 'soundDetails':
            return 'Какие группы, коллективы и артисты планируются? Укажите, пожалуйста, ведущих, спикеров, солистов, живые группы, оркестры, кавер-бэнды или использование фонограмм.';

        case 'soundRider':
            if (state.lastAction === 'ask_sound_rider_yes') {
                return 'Тогда, пожалуйста, пришлите звуковой райдер или опишите его требования.';
            }

            return 'Есть ли звуковой райдер?';

        case 'backline':
            return 'Потребуется ли бэклайн для музыкантов — сценические мониторы, барабанная установка, гитарные или басовые комбо, инструменты? Если не требуется, просто напишите об этом.';

        case 'lightDetails':
            return 'Какие задачи по свету необходимо решить? Например: подсветка сцены, создание атмосферы в помещении, аплайтинг и т. д.';

        case 'lightFixtures':
            if (state.lastAction === 'ask_light_fixtures_yes') {
                return 'Тогда, пожалуйста, пришлите или опишите требования к типу и количеству световых приборов.';
            }

            return 'Есть ли требования к типу и количеству световых приборов?';

        case 'ledDetails': {
            const ledInfo = String(state.project.ledDetails || '');
            const hasDimensions = hasExplicitDimensions(ledInfo);
            const hasPlacement = /централ\w* экран|боков\w* экран|кулис\w*|юбк\w* сцен|слева|справа|по бокам|над сценой|за сценой|на сцене/i.test(ledInfo);
            if (hasDimensions && !hasPlacement) {
                return `Размер LED-экрана записал: ${ledInfo}. Сколько таких экранов нужно и где они будут расположены?`;
            }
            if (ledInfo) {
                return `Уточните, пожалуйста, количество экранов и размеры каждого. Известные детали: ${ledInfo}. Если размеры пока неизвестны, так и напишите.`;
            }
            return 'Сколько светодиодных экранов потребуется, каких они размеров и где будут расположены: центральный экран, боковые экраны, кулисы или юбки сцены? Если размеры пока неизвестны, так и напишите.';
        }

        case 'ledContent':
            return 'Что планируется транслировать на светодиодные экраны?';

        case 'ledSuspension':
            return 'Есть ли на площадке возможность подвеса оборудования или необходима напольная конструкция? Если подвес не требуется — так и напишите.';

        case 'mount':
            return 'Когда возможен монтаж?';

        case 'demount':
            return 'Когда возможен демонтаж?';

        case 'mountTime':
            return 'Подскажите, пожалуйста, во сколько можно начать монтаж.';

        case 'demountTime':
            return 'До какого времени необходимо завершить демонтаж?';

        case 'additionalServices':
            return 'Есть ли дополнительные услуги или пожелания, которые стоит учесть? Например, спецэффекты, видеотрансляция или работа по райдеру.';

        case 'specialConditions':
            return 'Есть ли особые условия по доступу на площадку, пропускам, оплате или документам?';

        default:
            return 'Подскажите, пожалуйста, дополнительную информацию по проекту.';
    }
}


// ============================================================
// SAFETY: МОДЕЛЬ НЕ ДОЛЖНА ЗАДАВАТЬ СВОЙ ВОПРОС
// ============================================================
// Следующий вопрос задаёт Sales Engine. Промпт запрещает модели задавать
// вопросы. Если она всё же закончила ответ вопросом, а наш вопрос будет
// добавлен, убираем только последнее предложение-вопрос. Остальной текст
// ответа не трогаем.

function dropTrailingModelQuestion(text) {
    const source = String(text || '').trim();
    if (!source) return '';

    const lines = source.split('\n');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (!lines.length) return '';

    const last = lines[lines.length - 1];
    const sentences = last.split(/(?<=[.!?])\s+/);
    const tail = sentences[sentences.length - 1];

    if (/\?\s*$/.test(tail)) {
        sentences.pop();
        const rest = sentences.join(' ').trim();
        if (rest) lines[lines.length - 1] = rest;
        else lines.pop();
    }

    return lines.join('\n').trim();
}

// Фраза-запрос к клиенту: вопрос или просьба что-то написать/уточнить.
function looksLikeFunnelRequest(sentence) {
    const value = String(sentence || '');
    return /\?/.test(value) ||
        /(?:^|[\s,;:—–-])(?:подскажите|уточните|укажите|расскажите|напишите|выберите|сообщите|опишите|пришлите)(?![а-яё])/i.test(value);
}

function stemTokens(text) {
    const words = String(text || '').toLowerCase().replace(/ё/g, 'е').match(/[а-я]{4,}/g) || [];
    return new Set(words.map(word => word.slice(0, 5)));
}

function overlapRatio(a, b) {
    const left = stemTokens(a);
    const right = stemTokens(b);
    if (!left.size || !right.size) return 0;
    let common = 0;
    for (const token of left) if (right.has(token)) common++;
    return common / Math.min(left.size, right.size);
}

// DeepSeek часто повторяет следующий вопрос воронки своими словами. Вопрос задаёт
// только Sales Engine, поэтому из ответа модели убираем повторы вопроса.
// Подтверждение («Записал: ...») остаётся.
function removeEchoedQuestions(text, engineQuestion, isClientQuestion) {
    const paragraphs = String(text || '').split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
    const kept = [];

    for (const paragraph of paragraphs) {

        // Пояснения вариантов «• Вариант — описание» нужны Дмитрию на случай вопроса клиента.
        // В обычном ответе их не показываем: варианты уже есть в вопросе или на кнопках.
        const definitionItems = (paragraph.match(/•[^•\n]{2,160}?\s[—–-]\s/g) || []).length;
        if (!isClientQuestion && definitionItems >= 2) continue;

        const sentences = paragraph.split(/(?<=[.!?])\s+/);
        const index = sentences.findIndex(looksLikeFunnelRequest);

        if (index === -1) {
            kept.push(paragraph);
            continue;
        }

        const questionPart = sentences.slice(index).join(' ');

        // Клиент сам задал вопрос: убираем только то, что повторяет наш вопрос.
        if (isClientQuestion && overlapRatio(questionPart, engineQuestion) < 0.5) {
            kept.push(paragraph);
            continue;
        }

        // Абзац начинается с вопроса: это повтор вопроса воронки, убираем целиком.
        if (index === 0) continue;

        // Подтверждение стояло перед вопросом в том же абзаце: оставляем его и обычные
        // предложения после вопроса. Продолжения вопроса («Например…», «Если…») убираем.
        const rest = [...sentences.slice(0, index)];
        let skipping = true;
        for (const sentence of sentences.slice(index + 1)) {
            if (skipping && (looksLikeFunnelRequest(sentence) || /^(?:например|если|можно|можете|либо|или|допустим|к\s+примеру)(?![а-яё])/i.test(sentence.trim()))) continue;
            skipping = false;
            rest.push(sentence);
        }
        kept.push(rest.join(' '));
    }

    let result = kept.join('\n\n');
    if (isClientQuestion) result = dropTrailingModelQuestion(result);
    return result;
}

// Отправки менеджеру из бота нет: менеджер видит диалог в Битриксе. Поэтому фразы
// «могу передать менеджеру запрос» заменяем честной.
function softenManagerPromises(text) {
    const replacement = 'Менеджер увидит этот вопрос в нашем диалоге и уточнит детали при подготовке предложения.';
    let replaced = false;

    const result = String(text || '').replace(
        /[^.!?\n]*(?:передам|передаю|передать|передадим|направлю|направить)[^.!?\n]*менеджер[^.!?\n]*[.!?]?/gi,
        () => {
            if (replaced) return '';
            replaced = true;
            return replacement;
        }
    );

    return result.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function dedupeLines(text) {
    const seen = new Set();
    const out = [];

    for (const raw of String(text || '').split('\n')) {
        const line = raw.replace(/\s+$/, '');
        const key = line.trim();

        if (!key) {
            if (out.length && out[out.length - 1] !== '') out.push('');
            continue;
        }

        // Повторяем только длинные строки: короткие пункты списков не трогаем.
        if (key.length > 20) {
            if (seen.has(key)) continue;
            seen.add(key);
        }

        out.push(line);
    }

    while (out.length && out[out.length - 1] === '') out.pop();
    return out.join('\n');
}


// ============================================================
// BUILD AI RESPONSE
// ============================================================

async function generateAssistantText(
    state,
    userText
) {

    const controlledQuestion =
        buildControlledQuestion(
            state
        );


    const salesContext =
        buildSalesContext(
            state
        );


    const system = `
${SYSTEM_PROMPT}

------------------------------------------------------------
SALES ENGINE CONTEXT
------------------------------------------------------------

Ты работаешь внутри Sales Engine MLK.

Текущий контекст проекта:

${JSON.stringify(
    salesContext,
    null,
    2
)}

------------------------------------------------------------
ВАЖНЫЕ ПРАВИЛА
------------------------------------------------------------

ПРАВИЛА ОБСЛУЖИВАНИЯ ОБОРУДОВАНИЯ MLK

${buildPersonnelPromptText()}

Не смешивай эти варианты и не обещай конкретное количество специалистов: оно определяется менеджером проекта. Если клиент выбирает дежурного техника, не говори, что техник будет запускать контент, управлять светом, звуком или экраном. Если такая задача нужна, уточни её и объясни, что для управления требуется соответствующий формат обслуживания.

ПРАВИЛО ПРО МЕНЕДЖЕРА

Не предлагай «передать запрос менеджеру» и не обещай передать информацию менеджеру: менеджер видит весь диалог и заявку сам. Если не можешь ответить, скажи, что менеджер уточнит это при подготовке предложения.

1. JS Sales Engine является источником истины
   по состоянию проекта и порядку квалификации.

2. Не задавай повторно вопросы, на которые уже есть ответ.

3. Не придумывай оборудование, цены, кейсы,
   характеристики или условия.

4. Не называй стоимость, если она не предоставлена
   явно в исходных данных.

5. Если клиент спрашивает о портфолио —
   используй только portfolio.txt.

6. Если клиент задал содержательный вопрос,
сначала ответь на него по имеющимся данным.

7. Если клиент исправляет информацию —
принимай новую информацию без спора.

8. КРИТИЧЕСКИ ВАЖНО:
ты НЕ определяешь следующий вопрос воронки.

Следующий вопрос полностью определяет
JS Sales Engine.

Текущий контролируемый вопрос передан тебе
только для понимания текущего этапа воронки.

НЕ задавай его самостоятельно.

НЕ задавай никаких других вопросов.

НЕ предлагай следующий этап.

После ответа на сообщение клиента остановись.
Следующий вопрос будет автоматически добавлен
JS Sales Engine.

9. Не перечисляй клиенту всю внутреннюю структуру
   Sales Engine.

10. Общайся естественно, коротко и по делу.
11. Не начинай каждый ответ словом «Принял». Чередуй естественные подтверждения: «Хорошо», «Отлично», «Записал», «Понял вас», «Зафиксировал». Не добавляй подтверждение, если оно не нужно.
12. Если клиент после подведения итога задаёт вопрос, ответь на него по существу и не отправляй итог повторно, если клиент сам не попросил повторить его.
13. На вопросы о компании и опыте MLK опирайся только на реальные сведения из переданного портфолио. Если клиент повторяет вопрос, не повторяй дословно предыдущий ответ: коротко уточни, какую именно информацию он хочет узнать, либо предложи передать вопрос менеджеру. Не выдумывай проекты, артистов, площадки и результаты.
14. Формулируй законченные сообщения. Не обрывай фразу на вводных конструкциях вроде «как только», «тогда», «поэтому», «если хотите»; если не хватает данных для содержательного ответа, используй короткую законченную формулировку.

11. КРИТИЧЕСКИ ВАЖНО: ты не имеешь права создавать
описания, значения, характеристики или классификации,
которых нет в переданных тебе данных.

12. Не придумывай информацию, которой нет в переданных
данных.

13. ОПИСАНИЯ УРОВНЕЙ ТЕХНИЧЕСКОГО ОСНАЩЕНИЯ:

Стандартный —
обычные требования к оборудованию и документации.

Высокие требования —
повышенные требования к оборудованию и документации,
прямые ТВ-трансляции.

Высший уровень —
мероприятия с высшими должностными лицами,
масштабные и международные мероприятия.

Эти описания являются достоверными и могут использоваться
в ответах клиенту.

При этом не придумывай дополнительные характеристики
уровней: конкретный состав оборудования, мощность,
количество приборов, модели техники и другие параметры,
если они отдельно не указаны в данных.

14. Никогда не утверждай, что информация находится
в рабочих материалах, promt.txt, portfolio.txt
или Sales Engine, если эта информация не была
явно передана тебе в текущем контексте.

15. Если не знаешь факт — так и скажи.
Не заменяй отсутствие информации правдоподобным
предположением.

------------------------------------------------------------
ТЕКУЩИЙ КОНТРОЛИРУЕМЫЙ ВОПРОС
------------------------------------------------------------

${
    controlledQuestion ||
    'Квалификация завершена.'
}

------------------------------------------------------------
PORTFOLIO
------------------------------------------------------------

${PORTFOLIO_TEXT}

------------------------------------------------------------
ИСТОЧНИКИ И ДОСТОВЕРНОСТЬ
------------------------------------------------------------

Используй только информацию, которая явно присутствует
в этом system prompt, SALES ENGINE CONTEXT, PORTFOLIO
или истории диалога.

Если информация отсутствует — не заполняй пробел
своими предположениями.

Наличие названия объекта, категории или варианта
не означает, что тебе известно его содержание.

Никогда не говори клиенту:
«это есть в моих рабочих материалах»,
«это указано в портфолио»,
«это есть в Sales Engine»,
если соответствующий факт действительно
не присутствует в переданном тебе контексте.

------------------------------------------------------------
`;


    const messages = [

        {
            role: 'system',
            content: system
        }

    ];


    // История разговора
    for (
        const item of
        state.history.slice(
            -12
        )
    ) {

        if (
            item.role === 'user'
        ) {

            messages.push({
                role: 'user',
                content:
                    item.content
            });

        } else if (
            item.role === 'assistant'
        ) {

            messages.push({
                role: 'assistant',
                content:
                    item.content
            });
        }
    }


    // Текущее сообщение
    if (userText) {

        messages.push({
            role: 'user',
            content: userText
        });
    }


    try {

        const response = await callDeepSeek(
            messages,
            {
                temperature: 0.4,
                max_tokens: 700,
                returnMeta: true
            }
        );

        const content = String(response?.content || '').trim();
        const danglingEnding = /(?:как только|тогда|поэтому|если хотите|поскольку|так как|для того чтобы|в случае если|и если|что касается|а также|например)\s*[,—–-]?$/i.test(content);
        if (response?.finishReason === 'length' || danglingEnding) {
            console.warn('[SALES] DeepSeek response looks truncated; replacing with a complete short acknowledgement.');
            return 'Спасибо, я зафиксировал информацию.';
        }

        return content;

    } catch (error) {

        console.error(
            '❌ Sales Engine DeepSeek response error:',
            error.message
        );


        // Воронкой продолжает управлять Sales Engine: сбой обрабатывается
        // выше (честный запасной ответ + следующий вопрос из состояния).
        throw error;
    }
}


// ============================================================
// MANAGER SUMMARY
// ============================================================

function buildManagerSummary(
    state
) {

    refreshApplicationCode(state);
    const p =
        state.project;

    const lines = [];
    const hasUnconfirmedValues = Object.values(state.confirmationStatus || {})
        .some(status => status === 'tentative' || status === 'unknown');
    const hasDeferredValues = Object.keys(state.deferredFields || {}).length > 0;

    lines.push(
        hasDeferredValues || hasUnconfirmedValues
            ? 'ЗАЯВКА MLK — ЕСТЬ ПРЕДВАРИТЕЛЬНЫЕ ДАННЫЕ ИЛИ ПУНКТЫ ДЛЯ УТОЧНЕНИЯ'
            : 'ЗАЯВКА MLK — ГОТОВА К ПОДГОТОВКЕ КП'
    );
    lines.push(`Номер заявки: ${state.applicationCode || 'не присвоен'}`);
    lines.push(`Внутренний ID: ${state.applicationId || 'не присвоен'}`);

    const statusLabels = {
        eventType: 'Формат', eventLevel: 'Уровень требований', guestCount: 'Количество гостей',
        personnel: 'Персонал', personnelDetails: 'Детали работы персонала',
        eventDays: 'Продолжительность мероприятия', dateStart: 'Дата начала', dateEnd: 'Дата окончания',
        eventTimes: 'Время начала и окончания мероприятия', dateStartTime: 'Время начала мероприятия',
        dateEndTime: 'Время окончания мероприятия', readyDate: 'Готовность оборудования',
        readyDateTime: 'Время готовности оборудования', dateConflict: 'Последовательность дат',
        location: 'Адрес площадки', city: 'Город площадки', place: 'Тип площадки', floor: 'Этаж', lift: 'Лифт',
        liftDimensions: 'Размеры лифта', equipment: 'Оборудование',
        stageDetails: 'Сценические конструкции', stageDims: 'Размеры сценических конструкций',
        stageSurface: 'Покрытие площадки для сцены', soundDetails: 'Звуковая программа',
        soundRider: 'Звуковой райдер', backline: 'Бэклайн', lightDetails: 'Задачи по свету',
        lightFixtures: 'Световые приборы', ledDetails: 'LED-экраны', ledContent: 'Контент LED',
        ledSuspension: 'Способ установки LED', mount: 'Монтаж', mountTime: 'Дата и время монтажа',
        demount: 'Демонтаж', demountTime: 'Дата и время демонтажа'
    };
    const statusDisplayValue = field => {
        const value = state.project[field];
        if (field === 'eventType') return formatEventForSummary(state.project);
        if (['dateStart', 'dateEnd', 'readyDate'].includes(field) && state.project[`${field}Approximate`]) return `ориентировочно ${displayProjectValue(value)}`;
        if (field === 'eventLevel') return getLevelLabel(value);
        if (field === 'personnel') return getPersonnelLabel(value);
        if (field === 'place') return getPlaceLabel(value);
        if (field === 'equipment') return getEquipmentLabels(value).join(', ') || 'уточнить';
        return displayProjectValue(value) || 'уточнить';
    };
    const tentativeStatuses = Object.entries(state.confirmationStatus || {}).filter(([, status]) => status === 'tentative');
    const unknownStatuses = Object.entries(state.confirmationStatus || {}).filter(([, status]) => status === 'unknown');
    const notRequiredStatuses = Object.entries(state.confirmationStatus || {}).filter(([, status]) => status === 'not_required');
    if (tentativeStatuses.length || unknownStatuses.length || notRequiredStatuses.length) {
        lines.push('СТАТУСЫ ПОДТВЕРЖДЕНИЯ:');
        for (const [field] of tentativeStatuses) lines.push(`• Предварительно: ${statusLabels[field] || field} — ${statusDisplayValue(field)}`);
        for (const [field] of unknownStatuses) lines.push(`• Неизвестно / уточнить: ${statusLabels[field] || field}`);
        for (const [field] of notRequiredStatuses) lines.push(`• Не требуется: ${statusLabels[field] || field}`);
    }

    lines.push('');


    // --------------------------------------------------------
    // CLIENT
    // --------------------------------------------------------

    lines.push(`Клиент: ${state.client.name || 'Не указано'}`);
    if (state.client.company) lines.push(`Компания: ${state.client.company}`);

    lines.push('');


    // --------------------------------------------------------
    // EVENT
    // --------------------------------------------------------

    lines.push(
        'МЕРОПРИЯТИЕ:'
    );

    lines.push(
        `Формат: ${formatEventForSummary(p)}`
    );

    if (p.eventName && p.eventName !== state.client.company) {
        lines.push(`Название мероприятия: ${displayProjectValue(p.eventName)}`);
    }


    if (
        p.eventLevel
    ) {

        lines.push(
            `Уровень: ${
                getLevelLabel(
                    p.eventLevel
                )
            }`
        );
    }


    if (
        p.guestCount !== null
    ) {

        lines.push(
            `Количество гостей: ${
                p.guestCount
            }`
        );
    }


    lines.push(
        `Персонал: ${
            getPersonnelLabel(
                p.personnel
            )
        }`
    );


    if (
        p.personnelDetails
    ) {

        lines.push(
            `Персонал / детали: ${
                displayProjectValue(
                    p.personnelDetails
                )
            }`
        );
    }


    lines.push('');


    // --------------------------------------------------------
    // DATES
    // --------------------------------------------------------

    lines.push(
        'ДАТЫ:'
    );


    lines.push(
        `Начало: ${
            p.dateStart ||
            'Не указано'
        }`
    );


    lines.push(
        `Окончание: ${
            p.dateEnd ||
            'Не указано'
        }`
    );


    lines.push(
        `Готовность: ${
            p.readyDateTimeRange && p.readyDate ? `${String(p.readyDate).slice(0, 10)} ${p.readyDateTimeRange}` : (p.readyDate || 'Не указано')
        }`
    );


    lines.push('');


    // --------------------------------------------------------
    // LOCATION
    // --------------------------------------------------------

    lines.push(
        'МЕСТО:'
    );


    lines.push(
        `Адрес: ${
            p.location ||
            'Не указано'
        }`
    );


    lines.push(
        `Тип места: ${
            getPlaceLabel(
                p.place
            )
        }`
    );


    if (
        p.floor !== null
    ) {

        lines.push(
            `Этаж: ${p.floor}`
        );
    }


    if (
        p.lift
    ) {

        lines.push(
            `Лифт: ${
                p.lift === 'has_lift'
                    ? 'Есть грузовой лифт'
                    : p.lift === 'passenger_lift'
                        ? 'Есть только пассажирский лифт'
                        : p.lift === 'stairs'
                            ? 'Носить по лестнице'
                            : p.lift
            }`
        );
    }


    if (
        p.liftDimensions
    ) {

        lines.push(
            `Размеры лифта: ${
                p.liftDimensions
            }`
        );
    }


    lines.push('');


    // --------------------------------------------------------
    // EQUIPMENT
    // --------------------------------------------------------

    lines.push(
        'ОБОРУДОВАНИЕ:'
    );


    if (
        Array.isArray(p.equipment) &&
        p.equipment.length
    ) {

        for (
            const item of
            getEquipmentLabels(
                p.equipment
            )
        ) {

            lines.push(
                `• ${item}`
            );
        }

    } else {

        lines.push(
            'Не указано'
        );
    }


    if (
        p.equipmentDetails
    ) {

        lines.push(
            `Дополнительно: ${
                displayProjectValue(
                    p.equipmentDetails
                )
            }`
        );
    }


    if (p.stageDetails) {

        lines.push(
            `Сценические конструкции: ${
                displayProjectValue(
                    p.stageDetails
                )
            }`
        );
    }

    if (Array.isArray(p.additionalPeriods) && p.additionalPeriods.length) {
        lines.push('ДОПОЛНИТЕЛЬНЫЕ ПЕРИОДЫ АРЕНДЫ:');
        for (const period of p.additionalPeriods) {
            lines.push(`• ${period.dateStart}${period.dateEnd && period.dateEnd.slice(0, 10) !== period.dateStart.slice(0, 10) ? ` — ${period.dateEnd}` : ''}`);
            for (const item of (period.equipment || [])) {
                const label = EQUIPMENT[item.category]?.label || item.category;
                lines.push(`  — ${label}${item.details ? `: ${item.details}` : ''}`);
            }
            if (period.note) lines.push(`  Примечание: ${period.note}`);
        }
    }
    if (Array.isArray(p.constructionRentalNotes) && p.constructionRentalNotes.length) {
        lines.push('Старые заметки по конструкциям (требуют проверки):');
        for (const item of p.constructionRentalNotes) lines.push(`• ${item.itemText}`);
    }


    if (p.stageSurface) {

        lines.push(
            `Поверхность установки: ${
                displayProjectValue(
                    p.stageSurface
                )
            }`
        );
    }


    if (p.soundDetails) {

        lines.push(
            `Звуковая программа: ${
                displayProjectValue(
                    p.soundDetails
                )
            }`
        );
    }


    if (p.backline) {

        lines.push(
            `Бэклайн: ${
                displayProjectValue(
                    p.backline
                )
            }`
        );
    }


    if (p.soundRider) {

        lines.push(
            `Звуковой райдер: ${
                displayProjectValue(
                    p.soundRider
                )
            }`
        );
    }


    if (p.lightDetails) {

        lines.push(
            `Задачи по свету: ${
                displayProjectValue(
                    p.lightDetails
                )
            }`
        );
    }


    if (p.lightFixtures) {

        lines.push(
            `Световые приборы: ${
                displayProjectValue(
                    p.lightFixtures
                )
            }`
        );
    }


    if (p.ledDetails) {

        lines.push(
            `LED-экраны: ${
                displayProjectValue(
                    p.ledDetails
                )
            }`
        );
    }


    if (p.ledContent) {

        lines.push(
            `Контент LED: ${
                displayProjectValue(
                    p.ledContent
                )
            }`
        );
    }


    if (p.ledSuspension) {

        lines.push(
            `Подвес LED: ${
                displayProjectValue(
                    p.ledSuspension
                )
            }`
        );
    }


    if (p.additionalServices) {

        lines.push(
            `Дополнительные услуги: ${
                displayProjectValue(
                    p.additionalServices
                )
            }`
        );
    }


    if (p.specialConditions) {

        lines.push(
            `Особые условия: ${
                displayProjectValue(
                    p.specialConditions
                )
            }`
        );
    }


    lines.push('');


    // --------------------------------------------------------
    // MOUNT / DEMOUNT
    // --------------------------------------------------------

    lines.push(
        'МОНТАЖ / ДЕМОНТАЖ:'
    );


    lines.push(
        `Монтаж: ${
            MOUNT[p.mount]?.label ||
            p.mount ||
            'Не указано'
        }`
    );


    if (
        p.mountTime
    ) {

        lines.push(
            `Дата и время монтажа: ${
                p.mountTime
            }`
        );
    }


    lines.push(
        `Демонтаж: ${
            DEMOUNT[p.demount]?.label ||
            p.demount ||
            'Не указано'
        }`
    );


    if (
        p.demountTime
    ) {

        lines.push(
            `Время демонтажа: ${
                p.demountTime
            }`
        );
    }


    lines.push('');


    if (
        p.clientRequest
    ) {

        lines.push(
            'ЗАПРОС КЛИЕНТА:'
        );

        lines.push(
            p.clientRequest
        );

        lines.push('');
    }


    if (
        p.additionalInfo
    ) {

        lines.push(
            'ДОПОЛНИТЕЛЬНАЯ ИНФОРМАЦИЯ:'
        );

        lines.push(
            p.additionalInfo
        );

        lines.push('');
    }


    if (p.budget) {
        lines.push(`Ориентир по бюджету: ${displayProjectValue(p.budget)}`);
    }

    if (state.client && state.client.contacts) {
        lines.push(`Контакты клиента: ${state.client.contacts}`);
    }

    if (p.budget || (state.client && state.client.contacts)) {
        lines.push('');
    }

    lines.push(
        state.confirmation && state.confirmation.status === 'confirmed'
            ? 'Клиент подтвердил заявку: да'
            : 'Клиент подтвердил заявку: ещё нет'
    );
    lines.push('');

    const deferredEntries = Object.entries(state.deferredFields || {});
    if (deferredEntries.length) {
        lines.push('ПУНКТЫ, КОТОРЫЕ НУЖНО УТОЧНИТЬ:');
        for (const [field, answer] of deferredEntries) {
            lines.push(`• ${DEFERRED_FIELD_LABELS[field] || field}: ответ клиента — «${answer}»`);
        }
        lines.push('');
    }

    lines.push(
        deferredEntries.length || hasUnconfirmedValues
            ? 'Статус: можно готовить предварительное КП; предварительные и отложенные пункты проверить с клиентом.'
            : 'Статус: готово к подготовке КП'
    );


    lines.push(
        'КП готовится в рабочие дни: Пн–Пт, 9:00–17:00.'
    );


    return lines.join('\n');
}


// ============================================================
// SUMMARY FOR CLIENT
// ============================================================

function buildClientSummary(
    state
) {

    refreshApplicationCode(state);
    const p =
        state.project;


    const lines = [];


    const name =
        state.client.name
            ? `${state.client.name}, `
            : '';


    lines.push(
        `${name}давайте подведём итог по вашей заявке № ${state.applicationCode || 'MLK — номер уточняется'}:`
    );


    lines.push('');

    if (state.client.company) {
        lines.push(`• Компания: ${displayProjectValue(state.client.company)}`);
    }

    lines.push(
        `• Формат: ${formatEventForSummary(p)}`
    );

    if (p.eventName && p.eventName !== state.client.company) {
        lines.push(`• Название мероприятия: ${displayProjectValue(p.eventName)}`);
    }


    if (
        p.eventLevel
    ) {

        lines.push(
            `• Уровень: ${getLevelLabel(p.eventLevel)}`
        );
    }


    if (
        p.guestCount !== null
    ) {

        lines.push(
            `• Гостей: ${p.guestCount}`
        );
    }


    lines.push(
        `• Персонал: ${getPersonnelLabel(p.personnel)}`
    );


    if (
        p.personnelDetails
    ) {

        lines.push(
            `• Детали работы персонала: ${
                displayProjectValue(
                    p.personnelDetails
                )
            }`
        );
    }


    lines.push(
        `• Дата начала: ${p.dateStart || 'уточним с вами'}${p.dateStartApproximate ? ' (ориентировочно)' : ''}`
    );


    lines.push(
        `• Дата окончания: ${p.dateEnd || 'уточним с вами'}${p.dateEndApproximate ? ' (ориентировочно)' : ''}`
    );


    lines.push(
        `• Готовность оборудования: ${p.readyDateTimeRange && p.readyDate ? `${String(p.readyDate).slice(0, 10)} ${p.readyDateTimeRange}` : (p.readyDate || 'уточним с вами')}${p.readyDateApproximate ? ' (ориентировочно)' : ''}`
    );


    lines.push(
        `• Адрес: ${p.location || 'уточним с вами'}`
    );


    lines.push(
        `• Тип места: ${getPlaceLabel(p.place)}`
    );


    if (
        p.floor !== null
    ) {

        lines.push(
            `• Этаж: ${p.floor === 'unknown' ? 'нужно уточнить' : p.floor}`
        );
    }


    if (
        p.lift
    ) {

        lines.push(
            `• Лифт: ${
                p.lift === 'has_lift'
                    ? 'Есть грузовой лифт'
                    : p.lift === 'passenger_lift'
                        ? 'Есть только пассажирский лифт'
                        : p.lift === 'stairs'
                            ? 'Оборудование будут поднимать по лестнице'
                            : p.lift === 'unknown'
                                ? 'Нужно уточнить'
                                : p.lift
            }`
        );
    }


    if (
        p.liftDimensions
    ) {

        lines.push(
            `• Размеры лифта: ${p.liftDimensions}`
        );
    }


    lines.push('');


    lines.push(
        '• Оборудование:'
    );


    if (
        Array.isArray(p.equipment) &&
        p.equipment.length
    ) {

        for (
            const item of
            getEquipmentLabels(
                p.equipment
            )
        ) {

            lines.push(
                `  — ${item}`
            );
        }

    } else {

        lines.push(
            '  — Не указано'
        );
    }


    if (
        p.equipmentDetails
    ) {

        lines.push(
            `• Дополнительно: ${
                displayProjectValue(
                    p.equipmentDetails
                )
            }`
        );
    }


    if (p.stageDetails) {

        lines.push(
            `• Сценические конструкции: ${
                displayProjectValue(
                    p.stageDetails
                )
            }`
        );
    }
    if (Array.isArray(p.additionalPeriods) && p.additionalPeriods.length) {
        lines.push('• Дополнительные периоды аренды:');
        for (const period of p.additionalPeriods) {
            lines.push(`  — ${period.dateStart}${period.dateEnd && period.dateEnd.slice(0, 10) !== period.dateStart.slice(0, 10) ? ` — ${period.dateEnd}` : ''}`);
            for (const item of (period.equipment || [])) {
                const label = EQUIPMENT[item.category]?.label || item.category;
                lines.push(`    • ${label}${item.details ? `: ${item.details}` : ''}`);
            }
        }
    }
    if (Array.isArray(p.constructionRentalNotes) && p.constructionRentalNotes.length) {
        lines.push('• Ранее сохранённые заметки по конструкциям требуют проверки.');
    }


    if (p.stageSurface) {

        lines.push(
            `• Поверхность установки: ${
                displayProjectValue(
                    p.stageSurface
                )
            }`
        );
    }


    if (p.soundDetails) {

        lines.push(
            `• Звуковая программа: ${
                displayProjectValue(
                    p.soundDetails
                )
            }`
        );
    }


    if (p.backline) {

        lines.push(
            `• Бэклайн: ${
                displayProjectValue(
                    p.backline
                )
            }`
        );
    }


    if (p.soundRider) {

        lines.push(
            `• Звуковой райдер: ${
                displayProjectValue(
                    p.soundRider
                )
            }`
        );
    }


    if (p.lightDetails) {

        lines.push(
            `• Задачи по свету: ${
                displayProjectValue(
                    p.lightDetails
                )
            }`
        );
    }


    if (p.lightFixtures) {

        lines.push(
            `• Световые приборы: ${
                displayProjectValue(
                    p.lightFixtures
                )
            }`
        );
    }


    if (p.ledDetails) {

        lines.push(
            `• LED-экраны: ${
                displayProjectValue(
                    p.ledDetails
                )
            }`
        );
    }


    if (p.ledContent) {

        lines.push(
            `• Контент LED: ${
                displayProjectValue(
                    p.ledContent
                )
            }`
        );
    }


    if (p.ledSuspension) {

        lines.push(
            `• Подвес LED: ${
                displayProjectValue(
                    p.ledSuspension
                )
            }`
        );
    }


    if (p.additionalServices) {

        lines.push(
            `• Дополнительные услуги: ${
                displayProjectValue(
                    p.additionalServices
                )
            }`
        );
    }


    if (p.specialConditions) {

        lines.push(
            `• Особые условия: ${
                displayProjectValue(
                    p.specialConditions
                )
            }`
        );
    }


    lines.push('');


    lines.push(
        `• Монтаж: ${
            MOUNT[p.mount]?.label ||
            displayProjectValue(p.mount) ||
            'уточним с вами'
        }`
    );


    if (
        p.mountTime
    ) {

        lines.push(
            `• Дата и время монтажа: ${p.mountTime}`
        );
    }


    lines.push(
        `• Демонтаж: ${
            DEMOUNT[p.demount]?.label ||
            displayProjectValue(p.demount) ||
            'уточним с вами'
        }`
    );


    if (
        p.demountTime
    ) {

        lines.push(
            `• Время демонтажа: ${p.demountTime}`
        );
    }


    if (p.budget) {
        lines.push(`• Ориентир по бюджету: ${displayProjectValue(p.budget)}`);
    }

    if (p.additionalInfo) {
        lines.push(`• Дополнительно: ${displayProjectValue(p.additionalInfo)}`);
    }

    if (state.client && state.client.contacts) {
        lines.push(`• Контакты: ${state.client.contacts}`);
    }


    lines.push('');


    if (Object.keys(state.deferredFields || {}).length || Object.values(state.confirmationStatus || {}).includes('tentative')) {
        lines.push('Некоторые детали пока предварительные или требуют уточнения с командой MLK.');
    } else {
        lines.push('Все основные данные зафиксированы.');
    }


    lines.push(
        'Пожалуйста, проверьте заявку. Если всё верно, нажмите «Подтвердить». Если нужно что-то изменить, нажмите «Исправить» или просто напишите, что поправить.'
    );


    return lines.join('\n');
}


// ============================================================
// STAGE
// ============================================================

function calculateStage(
    state,
    intent,
    missing
) {

    // Приём материалов — самостоятельный режим заявки. Он имеет приоритет
    // над обычными стадиями квалификации/резюме, пока клиент не выберет
    // «Обсудить проект».
    if (state?.intakeMode === true) {
        return 'file_intake';
    }

    if (
        intent === 'manager_request'
    ) {

        return 'manager_handoff';
    }


    if (
        state.confirmation &&
        state.confirmation.status === 'confirmed' &&
        !missing.length
    ) {

        return 'confirmed';
    }


    if (
        !state.history.length
    ) {

        return 'greeting';
    }


    // Даже после завершения квалификации клиент может продолжить разговор.
    // Вопрос не должен превращаться обратно в повторную отправку итога.
    if (
        intent === 'question' ||
        intent === 'equipment_question' ||
        intent === 'portfolio_question'
    ) {

        return 'clarification';
    }


    if (
        intent === 'objection'
    ) {

        return 'objection';
    }


    if (
        !missing.length
    ) {

        return 'summary';
    }


    return 'qualification';
}


// ============================================================
// FILE MESSAGE NORMALIZATION
// ============================================================

function normalizeMessage(message) {

    if (
        typeof message === 'string'
    ) {

        return {
            type: 'text',
            text: message.trim().replace(/,\s+/g, ', ').replace(/,(?=[^\s\d,])/g, ', ').replace(/;\s*/g, '; ').replace(/\s+([,;.!?])/g, '$1')
        };
    }


    if (
        !message ||
        typeof message !== 'object'
    ) {

        return {
            type: 'text',
            text: ''
        };
    }


    return {
        type:
            message.type ||
            'text',

        text:
            String(message.text || '').trim().replace(/,\s+/g, ', ').replace(/,(?=[^\s\d,])/g, ', ').replace(/;\s*/g, '; ').replace(/\s+([,;.!?])/g, '$1'),

        tag:
            message.tag ||
            null,

        value:
            message.value ??
            null,

        fileName:
            message.fileName ||
            null,

        fileText:
            message.fileText ||
            '',

        clientName:
            message.clientName ||
            message.name ||
            ''
    };
}


// ============================================================
// ACTION -> HUMAN TEXT FOR AI
// ============================================================

function actionToText(
    message
) {

    if (
        message.type !== 'action'
    ) {

        return '';
    }


    const map = {

        ask_format: {

            concerts:
                `Формат: ${EVENT_TYPES.concerts.label}`,

            conferences:
                `Формат: ${EVENT_TYPES.conferences.label}`,

            corporate:
                `Формат: ${EVENT_TYPES.corporate.label}`,

            exhibitions:
                `Формат: ${EVENT_TYPES.exhibitions.label}`,

            sports:
                `Формат: ${EVENT_TYPES.sports.label}`
        },


        ask_level: {

            standard:
                `Уровень: ${LEVELS.standard.label} (${LEVELS.standard.description})`,

            high:
                `Уровень: ${LEVELS.high.label} (${LEVELS.high.description})`,

            highest:
                `Уровень: ${LEVELS.highest.label} (${LEVELS.highest.description})`
        },


        ask_personnel: {

            management:
                'Персонал: Полное управление оборудованием',

            duty_technician:
                'Персонал: Дежурный техник',

            installation_dismantling:
                'Персонал: Только монтаж-демонтаж',

            other:
                'Персонал: Другое'
        },


        ask_place: {

            outdoor:
                'Место: Улица',

            indoor:
                'Место: Помещение',

            covered:
                'Место: Под навесом'
        },


        ask_lift: {

            has_lift:
                'Подъём: Есть грузовой лифт',

            passenger_lift:
                'Подъём: Есть только пассажирский лифт',

            stairs:
                'Подъём: Нужно носить по лестнице',

            unknown:
                'Подъём: Не знаю'
        },


        ask_mount: {

            any:
                'Монтаж: Любое по согласованию',

            night:
                'Монтаж: Ночью/рано утром'
        },


        ask_demount: {

            any:
                'Демонтаж: Любое по согласованию',

            deadline:
                'Демонтаж: До определённого времени'
        },


        ask_equipment: {

            sound:
                'Оборудование: Звуковое оборудование',

            led:
                'Оборудование: Светодиодные экраны',

            light:
                'Оборудование: Световое оборудование',

            stage:
                'Оборудование: Сценические конструкции',

            all:
                'Оборудование: Полный комплекс'
        },


        ask_days: {

            one_day:
                'Мероприятие: один день',

            multi_day:
                'Мероприятие: несколько дней'
        },


        ask_sound_rider: {

            yes:
                'Звуковой райдер: есть',

            no:
                'Звуковой райдер: нет'
        },


        ask_light_fixtures: {

            yes:
                'Требования к световым приборам: есть',

            no:
                'Требования к световым приборам: нет'
        }

    };


    const group =
        map[message.tag];


    if (!group) {
        return '';
    }


    if (
        Array.isArray(
            message.value
        )
    ) {

        return message.value
            .map(
                value =>
                    group[value]
            )
            .filter(Boolean)
            .join('\n');
    }


    if (
        message.value &&
        group[message.value]
    ) {

        return group[
            message.value
        ];
    }


    return '';
}


// ============================================================
// START MESSAGE
// ============================================================

function getIdentityIntroduction(state) {

    const name =
        state.client.name ||
        '';

    return `Здравствуйте${
        name
            ? `, ${name}`
            : ''
    }! Я Дмитрий, AI-консультант MLK по техническому оснащению мероприятий. Помогу собрать детали проекта и подготовить заявку для команды MLK.`;
}

function getGreeting(
    state
) {

    const name =
        state.client.name ||
        '';

    return `Здравствуйте${
        name
            ? `, ${name}`
            : ''
    }! 👋

Я Дмитрий, AI-консультант MLK по техническому оснащению мероприятий.

Помогу собрать информацию по вашему проекту и подготовить заявку для команды MLK.

Если у вас уже есть ТЗ, райдер, схема, презентация или другие материалы по проекту — можете отправить их сюда.

Если готовых материалов нет — можем просто обсудить проект здесь, в удобном для вас формате.

Как вам удобнее начать?`;
}

// Определяем, начал ли клиент сразу описывать проект.
// Не пытаемся оценивать полноту заявки: достаточно понять, что это уже
// содержательный запрос, а не приветствие или короткий общий вопрос.
function isSubstantiveInitialMessage(message) {

    const text = [
        message?.text || '',
        message?.fileText || ''
    ].join(' ').trim();

    if (!text) return false;

    if (message?.type === 'file') return true;

    if (text.length >= 90) return true;

    const projectDetailsPattern = /(?:аренд|прокат|экран|сцен|ферм|звук|свет|микшер|проектор|пульт|оборудован|монтаж|демонтаж|мероприят|конференц|выстав|стенд|площадк|манеж|декабр|январ|феврал|март|апрел|мая|июн|июл|август|сентябр|октябр|ноябр|дат|числ)[а-яё]*/i;

    return projectDetailsPattern.test(text);
}


// Определяем сообщение, которое состоит только из приветствия.
// В этом случае сначала отправляем стартовое приветствие с кнопками,
// а само приветствие клиента не передаём DeepSeek как ответ на ещё не отправленное сообщение.
function isGreetingOnlyMessage(message) {

    if (message?.type !== 'text') return false;

    const text = String(message?.text || '')
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/[!,.?;:()[\]{}"'«»—–-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (!text) return false;

    return /^(?:(?:добрый день|доброе утро|добрый вечер|здравствуйте|здравствуй|привет|доброго времени суток|день добрый|вечер добрый)(?:\s+(?:дмитрий|дима))?\s*)+$/.test(text);
}


// ============================================================
// START ACTIONS
// ============================================================

function getStartActions() {

    return [

        {
            type: 'send_files'
        },

        {
            type: 'quick_reply',
            tag: 'discuss_project'
        }

    ];
}


// ============================================================
// PROCESS START
// ============================================================

async function processStart(
    clientId,
    clientName = '',
    options = {}
) {

    const existing =
        await hydrateSalesState(
            clientId,
            clientName
        );

    ensureStateExtras(existing);

    // /start не должен автоматически стирать ни незавершённую,
    // ни уже подтверждённую заявку. Для любой существующей заявки
    // сначала предлагаем продолжить её или осознанно начать заново.
    if (
        !options.force &&
        hasApplicationProgress(existing)
    ) {

        const text =
            'Понял. Если начать заново, данные текущей заявки будут сброшены. Начать новую заявку или продолжить текущую?';

        existing.pendingRestart = true;

        addHistory(
            existing,
            'assistant',
            text
        );

        await persistSalesState(
            existing
        );

        return {
            text,
            actions: [
                makeButtonsAction('restart_confirm', [
                    { text: 'Продолжить', value: 'continue' },
                    { text: 'Начать заново', value: 'restart' }
                ])
            ],
            project: existing.project,
            missing: calculateMissing(existing),
            stage: existing.stage,
            intent: 'greeting',
            readyForManager: false,
            confirmationStatus: existing.confirmation.status,
            managerSummary: null
        };
    }

    const previousHistory = Array.isArray(existing.history)
        ? existing.history.slice()
        : [];
    const previousLastClientMessageAt = existing.lastClientMessageAt || null;
    const previousPendingDayMessages = Array.isArray(existing.pendingDayMessages)
        ? existing.pendingDayMessages.slice()
        : [];
    const previousPendingDayChoice = existing.pendingDayChoice || null;
    const previousPendingDayChoiceRecorded = existing.pendingDayChoiceRecorded === true;
    const previousPendingDayRestartApplied = existing.pendingDayRestartApplied === true;

    // Контакты относятся к клиенту, а не к отдельной заявке.
    // При перезапуске очищаем проектные поля, но сохраняем имя и контакты.
    const savedClientName =
        clientName || existing.client?.name || '';
    const savedClientContacts = existing.client?.contacts || '';
    // Компания относится к конкретному проекту и при полном перезапуске очищается;
    // имя клиента и контакты сохраняем как постоянные данные клиента.
    const clientCompany = '';

    const state =
        resetSalesClient(
            clientId,
            savedClientName
        );

    state.client.name = savedClientName;
    state.client.contacts = savedClientContacts;
    state.client.company = clientCompany;

    // Новая заявка получает чистые проектные поля, но история общения
    // с клиентом сохраняется и остаётся доступной Дмитрию и менеджеру.
    state.history = previousHistory.slice(-MAX_HISTORY);
    state.lastClientMessageAt = previousLastClientMessageAt;
    state.pendingDayMessages = previousPendingDayMessages;
    state.pendingDayChoice = previousPendingDayChoice;
    state.pendingDayChoiceRecorded = previousPendingDayChoiceRecorded;
    state.pendingDayRestartApplied = options.dayPromptRestart === true
        ? true
        : previousPendingDayRestartApplied;


    const text = options.compactGreeting
        ? getIdentityIntroduction(state)
        : getGreeting(state);


    addHistory(
        state,
        'assistant',
        text
    );


    state.lastAction =
        'start_menu';

    state.updatedAt =
        new Date().toISOString();

    await persistSalesState(
        state
    );


    return {

        text,

        actions:
            getStartActions(),

        project:
            state.project,

        missing:
            calculateMissing(
                state
            ),

        stage:
            'greeting',

        intent:
            'greeting',

        readyForManager:
            false,

        managerSummary:
            null
    };
}


// ============================================================
// APPLY ACTION
// ============================================================

function applyAction(
    state,
    message
) {

    if (
        message.type !== 'action'
    ) {
        return '';
    }


    const tag =
        message.tag;

    const value =
        message.value;


    if (
        tag === 'ask_format' &&
        value &&
        EVENT_TYPES[value]
    ) {

        state.project.eventType = value;
        state.project.eventTypeOriginal = null;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.eventType = 'confirmed';
        if (state.deferredFields) delete state.deferredFields.eventType;

        return actionToText(
            message
        );
    }


    if (
        tag === 'ask_level' &&
        value &&
        LEVELS[value]
    ) {

        state.project.eventLevel = value;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.eventLevel = 'confirmed';
        if (state.deferredFields) delete state.deferredFields.eventLevel;

        return actionToText(
            message
        );
    }


    if (
        tag === 'ask_personnel' &&
        value &&
        PERSONNEL[value]
    ) {

        state.project.personnel = value;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.personnel = 'confirmed';
        if (state.deferredFields) delete state.deferredFields.personnel;

        return actionToText(
            message
        );
    }


    if (
        tag === 'ask_place' &&
        value &&
        PLACES[value]
    ) {

        state.project.place = value;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.place = 'confirmed';
        if (state.deferredFields) delete state.deferredFields.place;

        return actionToText(
            message
        );
    }


    if (
        tag === 'ask_lift' &&
        value
    ) {

        if (
            value === 'has_lift' ||
            value === 'passenger_lift' ||
            value === 'stairs' ||
            value === 'unknown'
        ) {

            state.project.lift = value;
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.lift = value === 'unknown' ? 'unknown' : 'confirmed';
            if (state.deferredFields) delete state.deferredFields.lift;

            return actionToText(
                message
            );
        }
    }


    if (
        tag === 'ask_equipment'
    ) {

        if (
            Array.isArray(value)
        ) {

            const equipment =
                normalizeEquipment(
                    value
                );

            if (
                equipment.length
            ) {

                state.project.equipment = equipment;
                state.confirmationStatus = state.confirmationStatus || {};
                state.confirmationStatus.equipment = 'confirmed';
                delete state.pendingEquipmentReplacement;
                if (state.deferredFields) delete state.deferredFields.equipment;

                return actionToText(
                    message
                );
            }
        }


        if (
            value &&
            EQUIPMENT[value]
        ) {

            state.project.equipment = [value];
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.equipment = 'confirmed';
            delete state.pendingEquipmentReplacement;
            if (state.deferredFields) delete state.deferredFields.equipment;

            return actionToText(
                message
            );
        }
    }


    // SOUND RIDER
    if (
        tag === 'ask_sound_rider' &&
        value
    ) {

        if (value === 'yes') {

            // Клиент подтвердил наличие райдера. Сохраняем это как
            // отдельный факт, чтобы calculateMissing() не задавал вопрос
            // о наличии повторно, пока клиент отправляет документ.
            state.project.soundRider =
                'Клиент подтвердил наличие звукового райдера; файл ожидается.';
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.soundRider = 'tentative';
            if (state.deferredFields) delete state.deferredFields.soundRider;
            state.pendingSoundRider = true;
            state.lastAction = null;

            return 'Хорошо, присылайте звуковой райдер.';
        }

        if (value === 'no') {

            state.project.soundRider =
                'not_required';
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.soundRider = 'not_required';

            state.lastAction =
                'ask_sound_rider_no';

            return 'Звукового райдера нет.';
        }
    }


    // LIGHT FIXTURES
    if (
        tag === 'ask_light_fixtures' &&
        value
    ) {

        if (value === 'yes') {

            state.lastAction =
                'ask_light_fixtures_yes';

            return 'Требования к световым приборам есть.';
        }

        if (value === 'no') {

            // «Нет отдельных требований» не означает, что световые приборы
            // не нужны: сохраняем отсутствие особых требований, а не отказ.
            state.project.lightFixtures =
                'Отдельных требований к типу и количеству световых приборов нет';
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.lightFixtures = 'confirmed';
            if (state.deferredFields) delete state.deferredFields.lightFixtures;

            state.lastAction =
                'ask_light_fixtures_no';

            return 'Понял вас: отдельных требований к типу и количеству световых приборов нет.';
        }
    }


    if (
        tag === 'ask_mount' &&
        value &&
        MOUNT[value]
    ) {

        state.project.mount =
            value;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.mount = 'confirmed';

        return actionToText(
            message
        );
    }


    if (
        tag === 'ask_demount' &&
        value &&
        DEMOUNT[value]
    ) {

        state.project.demount =
            value;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.demount = 'confirmed';

        return actionToText(
            message
        );
    }


    if (tag === 'ask_days' && (value === 'one_day' || value === 'multi_day')) {

        state.project.multiDay = value === 'multi_day';
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.eventDays = 'confirmed';

        return value === 'multi_day'
            ? 'Мероприятие продлится несколько дней.'
            : 'Мероприятие пройдёт в один день.';
    }


    if (tag === 'ask_ready_choice' && value) {

        const startDate = String(state.project.dateStart || '').slice(0, 10);

        if (value === 'event_day' && startDate) {
            state.project.readyDate = startDate;
            state.project.readyDateTimeRange = null;
            state.project.readyChoice = 'event_day';
            state.project.readyDerivedFrom = startDate;
            if (state.deferredFields) delete state.deferredFields.readyDate;
            return 'Оборудование должно быть готово в день мероприятия.';
        }

        if (value === 'day_before' && startDate) {
            state.project.readyDate = addDaysToIsoDate(startDate, -1);
            state.project.readyDateTimeRange = null;
            state.project.readyChoice = 'day_before';
            state.project.readyDerivedFrom = startDate;
            if (state.deferredFields) delete state.deferredFields.readyDate;
            return 'Оборудование должно быть готово за день до мероприятия.';
        }

        state.project.readyChoice = 'earlier';
        return 'Оборудование нужно подготовить раньше, чем за день до мероприятия.';
    }


    if (tag === 'optional_skip' && OPTIONAL_STEPS.includes(value)) {

        ensureOptional(state)[value] = 'skipped';
        return 'Пропустить.';
    }


    if (
        tag === 'ask_date_start'
    ) {

        if (value) {

            state.project.dateStart = String(value);
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.dateStart = 'confirmed';
            if (state.deferredFields) delete state.deferredFields.dateStart;

            return `Дата начала: ${value}`;
        }
    }


    if (
        tag === 'ask_date_end'
    ) {

        if (value) {

            state.project.dateEnd = String(value);
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.dateEnd = 'confirmed';
            if (state.deferredFields) delete state.deferredFields.dateEnd;

            return `Дата окончания: ${value}`;
        }
    }


    if (
        tag === 'ask_ready_date'
    ) {

        if (value) {

            state.project.readyDate = String(value);
            state.project.readyDateTimeRange = null;
            state.confirmationStatus = state.confirmationStatus || {};
            state.confirmationStatus.readyDate = 'confirmed';
            if (state.deferredFields) delete state.deferredFields.readyDate;

            return `Дата готовности оборудования: ${value}`;
        }
    }


    return '';
}


// ============================================================
// FILE PROCESSING
// ============================================================

async function processFileMessage(
    state,
    message
) {

    const fileName =
        message.fileName ||
        'файл';


    addHistory(
        state,
        'user',
        `[Файл: ${fileName}]`
    );

    // Если клиент ранее подтвердил наличие звукового райдера,
    // фиксируем факт получения файла в рамках ожидаемого райдера.
    // Общая логика приёма и передачи файлов при этом не меняется.
    if (state.pendingSoundRider || state.lastAction === 'ask_sound_rider_yes') {
        state.project.soundRider = `Райдер получен: ${fileName}`;
        state.confirmationStatus = state.confirmationStatus || {};
        state.confirmationStatus.soundRider = 'confirmed';
        state.pendingSoundRider = false;
        if (state.lastAction === 'ask_sound_rider_yes') state.lastAction = 'ask_sound_rider_received';
        if (state.deferredFields) delete state.deferredFields.soundRider;
    }

    // Если bot.js когда-нибудь передаст извлечённый
    // текст файла — Sales Engine сможет его проанализировать.
    //
    // Сейчас намеренно не придумываем extraction,
    // потому что transport-слой должен сам решить,
    // как извлекать текст из PDF/DOCX/XLSX.

    if (
        message.fileText
    ) {

        const extracted =
            await extractClientData(
                state,
                message.fileText
            );

        mergeProjectData(
            state,
            extracted,
            message.fileText
        );

        cleanDependentFields(
            state
        );
    }


    state.updatedAt =
        new Date().toISOString();


    // В отдельном режиме «Отправить ТЗ / файлы» сохраняем прежний ответ:
    // этот сценарий не должен меняться вместе с обработкой файлов в квалификации.
    if (state.intakeMode === true) {
        return `Файл «${fileName}» получил. Передам его менеджеру для изучения. Можете отправить остальные материалы. Когда будете готовы обсудить проект, нажмите кнопку «Обсудить проект».`;
    }

    // Во время обычной квалификации не утверждаем, что содержимое файла уже прочитано.
    return `Файл «${fileName}» получил. Передам его менеджеру для изучения. Если в документе есть важные параметры, которые нужно учесть в заявке, менеджер сможет проверить их при подготовке предложения.`;
}


// ============================================================
// NATURAL ACKNOWLEDGEMENT VARIATION
// ============================================================

function varyAcknowledgement(text, state) {
    const source = String(text || '');
    const match = source.match(/^\s*(Принял|Хорошо|Отлично|Записал|Понял вас|Понял|Зафиксировал)([,!:—–-]?)\s*/i);
    if (!match) return source;

    const variants = ['Хорошо', 'Отлично', 'Записал', 'Понял вас', 'Зафиксировал'];
    const recent = (state?.history || []).slice(-8).filter(item => item.role === 'assistant').map(item => {
        const found = String(item.content || item.text || '').match(/^\s*(Хорошо|Отлично|Записал|Понял вас|Зафиксировал|Принял)(?=[,!:—–-]|\s|$)/i);
        return found ? found[1].toLowerCase() : '';
    }).filter(Boolean);
    const available = variants.filter(value => !recent.includes(value.toLowerCase()));
    const choices = available.length ? available : variants;
    const index = Math.max(0, Number(state?.history?.length || 0)) % choices.length;
    let rest = source.slice(match[0].length);
    // Модель иногда повторяет глагол в конце: «Зафиксировал: улица — зафиксировал.»
    const trimmedRest = rest.replace(/\s*[—–,-]?\s*(?:зафиксировал[аи]?|записал[аи]?|принял[аи]?|понял[аи]?)(?=[.!]*[ \t]*(?:\n|$))/i, '');
    if (trimmedRest.trim().length > 2 && trimmedRest !== rest) rest = trimmedRest;
    const punctuation = match[2] || (!rest || /^[.!?]/.test(rest) ? '' : ',');
    return choices[index] + punctuation + rest;
}


// Удаляет только приветствие в самом начале ответа DeepSeek,
// если Sales Engine уже добавил своё стартовое приветствие перед ним.
// Остальной текст ответа и приветствия внутри содержательной фразы не трогаем.
function removeLeadingGreetingWhenInitialGreetingExists(text) {
    let value = String(text || '').trim();
    if (!value) return '';

    const greetingPattern = /^\s*(?:добрый\s+(?:день|вечер|утро)|здравствуйте|здравствуй|привет(?:ствую)?)(?:\s*,?\s+[A-ZА-ЯЁ][A-ZА-ЯЁa-zа-яё-]*)?[!,.…]+(?:\s*[\u{1F300}-\u{1FAFF}])?\s*/iu;
    value = value.replace(greetingPattern, '').trim();

    return value;
}

function cleanAcknowledgementText(text) {
    let value = String(text || '').trim();
    if (!value) return '';

    // Добавляем пробел после пунктуации, но не разрываем время 19:00.
    value = value
        .replace(/([,;!?])(?=[^\s\d,;!?])/g, '$1 ')
        .replace(/([а-яёa-z])([,;:])(?=\d)/gi, '$1$2 ')
        .replace(/(?<!\.)\.\.(?!\.)/g, '.')
        .replace(/:(?=\S)(?!\d)/g, ': ')
        .replace(/^(\s*(?:Хорошо|Отлично)),\s*[—–-]\s*/i, '$1, ')
        .replace(/^(\s*(?:Записал|Записала|Зафиксировал|Зафиксировала|Понял вас|Понял|Поняла|Принял|Приняла)),\s*[—–-]\s*/i, '$1: ')
        .replace(/^(\s*(?:Записал|Записала|Зафиксировал|Зафиксировала|Понял вас|Понял|Поняла|Принял|Приняла)),\s+(?=[а-яё])/i, '$1: ');

    const ack = '(?:хорошо|отлично|записал(?:а)?|понял(?:а)?(?: вас)?|зафиксировал(?:а)?|принял(?:а)?)';

    // Убираем повтор подтверждения сразу после двоеточия:
    // «Зафиксировал: зафиксировал — персонал...» -> «Зафиксировал: персонал...».
    // DeepSeek иногда возвращает подтверждение и в начале, и внутри сформированной фразы.
    value = value.replace(
        new RegExp('^\\s*(' + ack + ')\\s*[:,]\\s*' + ack + '\\s*[:;,—–-]\\s*', 'i'),
        '$1: '
    );

    // «... — зафиксировал» и «... . Зафиксировал» не должны дублировать подтверждение.
    value = value.replace(new RegExp('\\s*[—–-]\\s*' + ack + '[.!?]*\\s*$', 'i'), '.');
    value = value.replace(new RegExp('([.!?])\\s*' + ack + '[.!?]*\\s*$', 'i'), '$1');

    // «Зафиксировал: спектакль. Записал.» -> одно подтверждение.
    const duplicate = value.match(new RegExp('^\\s*(' + ack + ')\\s*[:,!]\\s*(.+?)\\.\\s*' + ack + '[.!?]*\\s*$', 'i'));
    if (duplicate) value = `${duplicate[1][0].toUpperCase()}${duplicate[1].slice(1)}: ${duplicate[2].trim()}.`;

    // Только пробелы и табуляции: переводы строк (абзацы, списки) не трогаем.
    value = value.replace(/[ \t]+([,.!?;:])/g, '$1').replace(/([,;:])[ \t]{2,}/g, '$1 ');
    return value.trim();
}

// ============================================================
// PREPARE RESULT
// ============================================================

function prepareResult(
    state,
    text,
    intent
) {

    ensureStateExtras(state);
    refreshApplicationCode(state);

    const missing =
        calculateMissing(
            state
        );

    const optionalStep =
        missing.length
            ? null
            : getPendingOptionalStep(state);

    // В режиме приёма файлов нельзя объявлять заявку собранной,
    // запрашивать подтверждение или показывать кнопки подтверждения.
    const complete =
        state.intakeMode !== true &&
        !missing.length && !optionalStep;


    state.missing =
        missing;


    state.intent =
        intent;


    state.stage =
        calculateStage(
            state,
            intent,
            optionalStep ? [{ field: 'optional' }] : missing
        );


    state.updatedAt =
        new Date().toISOString();


    // Заявка собрана. Клиент должен её подтвердить или исправить.
    if (
        complete &&
        state.confirmation.status !== 'confirmed' &&
        state.confirmation.status !== 'editing'
    ) {
        state.confirmation.status = 'awaiting';
    }


    let finalText =
        text;


    if (
        complete &&
        intent === 'qualification' &&
        state.stage === 'summary'
    ) {

        finalText =
            buildClientSummary(
                state
            );
    }


    let actions;

    if (optionalStep) {
        actions = getOptionalSkipActions(optionalStep);
    } else if (complete) {
        if (state.confirmation.status === 'confirmed') actions = [];
        else if (state.confirmation.status === 'editing') actions = state.confirmation.editBlock ? [] : getEditBlockActions();
        else actions = getConfirmActions();
    } else {
        actions = getActions(state);
    }


    return {

        text:
            finalText,

        actions,

        project:
            state.project,

        missing,

        stage:
            state.stage,

        intent,

        // Заявка полностью собрана (включая необязательные вопросы).
        // Отправки менеджеру нет: диалог дублируется в Битрикс24.
        readyForManager:
            complete,

        confirmationStatus:
            state.confirmation.status,

        managerSummary:
            complete
                ? buildManagerSummary(
                    state
                )
                : null
    };
}


// ============================================================
// INFER FIELD FOR LATE CORRECTIONS
// ============================================================

function inferCorrectionField(state, text) {
    const value = String(text || '').trim().toLowerCase().replace(/ё/g, 'е');
    if (!value) return null;
    if (/(?:размер\w*.{0,20}лифт|лифт.{0,35}\d+\s*(?:м|метр)?\s*(?:×|х|x|на)\s*\d+)/i.test(value)) return 'liftDimensions';
    if (/\bлифт\b|грузов\s+лифт|пассажирск\s+лифт|по лестниц/i.test(value)) return 'lift';
    if (/демонтаж|демонтир|сняти\w*/i.test(value)) return 'demount';
    if (/(?:время|дата)\s+монтаж\w*|монтаж\w*.{0,20}время/i.test(value)) return 'mountTime';
    if (/монтаж|монтир|установк\w*/i.test(value)) return 'mount';
    if (/led|светодиодн\w* экран|\bэкран\b|пиксел/i.test(value)) return 'ledDetails';
    if (/\b(?:гост\w*|человек\w*|участник\w*)\b/i.test(value)) return 'guestCount';
    if (/(?:дата\s+и\s+время\s+)?окончан\w*.{0,35}(?:поменял\w*|изменил\w*|перенес\w*)|(?:поменял\w*|изменил\w*|перенес\w*).{0,35}(?:дат\w*|врем\w*).{0,25}окончан\w*|дата окончания|заканчива\w*|закончится|по \d{1,2}\s+(?:январ|феврал|март|апрел|ма|июн|июл|август|сентябр|октябр|ноябр|декабр)/i.test(value)) return 'dateEnd';
    if (/начал\w* мероприяти|дата начала|старт\w* мероприяти|репетиц/i.test(value)) return 'dateStart';
    if (/готовност\w* оборудован|оборудован\w* готов\w*/i.test(value)) return 'readyDate';
    if (/адрес|место проведения|площадк\w* находится/i.test(value)) return 'location';
    if (/этаж/i.test(value)) return 'floor';
    if (/сцен\w* конструкц|ферм\w*|подиум|крыша сцены/i.test(value)) return 'stageDetails';
    if (/персонал|техник\w*|монтажник\w*/i.test(value)) return 'personnel';
    return null;
}


function normalizeKeyboardLayoutToRussian(value) {
    const en = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
    const ru = "йцукенгшщзхъфывапролджэячсмитьбюё";
    const map = new Map([...en].map((char, index) => [char, [...ru][index]]));
    return [...String(value || '').toLowerCase()].map(char => map.get(char) || char).join('');
}

// Время для «готовности оборудования»: ищем его в самой фразе про готовность
// («Все должно стоять 4 декабря в 10.00»), а не берём первое время из сообщения
// (начало мероприятия «с 9.00»).
function parseReadinessTime(text) {
    const value = String(text || '');
    const phrase = value.match(/(?:все|всё)\s+должно\s+(?:стоять|быть\s+готово)|должн[аоы]\s+быть\s+готов[аоы]?|готовност[а-яё]*|оборудовани[а-яё]*[^.\n]{0,40}готов[а-яё]*/i);
    if (!phrase) return parseTimeAnswer(value);

    const afterPhrase = parseTimeAnswer(value.slice(phrase.index));
    if (afterPhrase) return afterPhrase;

    const clauseBefore = value.slice(0, phrase.index).split(/[.;\n]/).pop();
    return parseTimeAnswer(clauseBefore);
}

function parseTimeAnswer(text) {
    // Нормализуем разговорные числительные: «до 2-ух часов ночи» -> «до 2 часов ночи».
    const source = String(text || '').trim().toLowerCase().replace(/ё/g, 'е').replace(/(\d{1,2})[-‑](?:ух|ых|х)(?=\s|$|[.,!?])/gi, '$1');
    const candidates = [source, normalizeKeyboardLayoutToRussian(source)];
    for (const candidate of candidates) {
        let match = candidate.match(/(?:^|\b)(\d{1,2})[:.]([0-5]\d)(?:\b|$)/);
        let hour;
        let minute;
        let period = '';
        if (match) {
            hour = Number(match[1]);
            minute = Number(match[2]);
        } else {
            // В ответе на вопрос о времени клиент часто добавляет пояснение:
            // «в этот же день, только где-то к 17 нужно». Берём время после
            // явного предлога, даже если после числа продолжается предложение.
            match = candidate.match(/(?:^|\s)(?:где[- ]то\s+)?(?:в|к|до|около|примерно)\s*(\d{1,2})(?::([0-5]\d))?\s*(утра|дня|вечера|ночи)?(?=\s|$|[,.;!?])/i);
            if (match) {
                hour = Number(match[1]);
                minute = Number(match[2] || 0);
                period = String(match[3] || '').toLowerCase();
            } else {
                match = candidate.match(/(?:^|\s)(?:(?:в|к|до|около|примерно)\s*)?(\d{1,2})(?:\s*(?:час(?:а|ов)?|ч))?\s*(утра|дня|вечера|ночи)?(?:\s*[.!?,]*)$/i);
            // Клиент может дать время внутри длинной фразы:
            // «около 11 вечера, может в пол двенадцатого».
            // Берём первое явно названное время и сохраняем его как приблизительное,
            // вместо того чтобы повторно задавать тот же вопрос.
                if (!match) {
                    match = candidate.match(/(?:^|\s)(?:около\s+|примерно\s+|может(?:\s+быть)?\s+|возможно\s+|наверное\s+|в\s+)?(\d{1,2})\s*(утра|дня|вечера|ночи)(?=\s|[,.;!?]|$)/i);
                }
                if (!match) continue;
                hour = Number(match[1]);
                minute = 0;
                period = String(match[2] || '').toLowerCase();
            }
        }
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) continue;
        if (period === 'утра' && hour === 12) hour = 0;
        else if (period === 'дня' && hour < 12) hour += 12;
        else if (period === 'вечера' && hour < 12) hour += 12;
        else if (period === 'ночи' && hour === 12) hour = 0;
        return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    }
    return null;
}

function to24h(hourValue, minuteValue, period) {
    let hour = Number(hourValue);
    const minute = Number(minuteValue || 0);
    const p = String(period || '').toLowerCase();
    if (hour > 23 || minute > 59) return null;
    if (p === 'утра' && hour === 12) hour = 0;
    else if ((p === 'дня' || p === 'вечера') && hour < 12) hour += 12;
    else if (p === 'ночи' && hour === 12) hour = 0;
    return { hour, minute, explicitPeriod: Boolean(p) };
}

const fmtTime = t => `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`;

// Время в свободном тексте. Число считается временем, если у него есть минуты,
// перед ним стоит предлог (с, в, к, до, по, около) или после него «утра/вечера/часов».
// Даты («5 декабря», «12.12.2026») пропускаются.
function extractTimeCandidates(source) {
    const result = [];
    const regex = /(?<![\d:.,])(\d{1,2})(?:[:.]([0-5]\d))?(?!\d)/g;
    let match;

    while ((match = regex.exec(source))) {
        const end = match.index + match[0].length;
        const before = source.slice(Math.max(0, match.index - 14), match.index);
        const after = source.slice(end, end + 14);

        if (/^\s*(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря|числа)/.test(after)) continue;
        if (/^\.\d{2}/.test(source.slice(end))) continue;

        const hasMinutes = match[2] !== undefined;
        const prepositionBefore = /(?:^|[\s(,])(?:с|со|c|в|к|до|по|около|примерно)\s*$/i.test(before);
        const periodAfter = after.match(/^\s*(утра|дня|вечера|ночи)/);
        const hourWord = /^\s*(?:час(?:а|ов)?|ч)(?![а-я])/.test(after);

        if (!(hasMinutes || prepositionBefore || periodAfter || hourWord)) continue;

        const parsed = to24h(match[1], match[2], periodAfter ? periodAfter[1] : '');
        if (!parsed) continue;

        result.push({ time: fmtTime(parsed), before });
    }

    return result;
}

// Возвращает { start, end } (строки HH:mm; любая может быть null).
function parseEventTimes(text) {
    const source = String(text || '').toLowerCase().replace(/ё/g, 'е');

    // «с 10 до 18», «10:00-18:00», «с 10 утра до 6 вечера»
    const range = source.match(/(?:^|[^\d:.])(\d{1,2})(?:[:.]([0-5]\d))?\s*(утра|дня|вечера|ночи)?\s*(?:до|по|[-–—])\s*(\d{1,2})(?:[:.]([0-5]\d))?\s*(утра|дня|вечера|ночи)?(?![\d:.]*\d{2,})/);
    if (range) {
        const a = to24h(range[1], range[2], range[3]);
        let b = to24h(range[4], range[5], range[6]);
        if (a && b) {
            // «с 10 до 6» без пометок: скорее всего вечер.
            if (!b.explicitPeriod && !range[5] && b.hour < a.hour && b.hour <= 11 && b.hour + 12 > a.hour) b = { ...b, hour: b.hour + 12 };
            return { start: fmtTime(a), end: fmtTime(b) };
        }
    }

    // «c 15:00 и закончится в 21», «начало в 18:00, конец в 23:30»
    const found = extractTimeCandidates(source);
    if (found.length >= 2) return { start: found[0].time, end: found[1].time };

    if (found.length === 1) {
        const only = found[0];
        const endish = /(?:заканч|окончан|законч|заверш|конец)/.test(source) || /(?:^|\s)до\s*$/.test(only.before);
        const startish = /(?:начал|начн|старт|открыт)/.test(source) || /(?:^|\s)(?:с|со|c)\s*$/i.test(only.before);
        return endish && !startish ? { start: null, end: only.time } : { start: only.time, end: null };
    }

    const single = parseTimeAnswer(text);
    if (single) {
        const refersToEnd = /(?:заканч\w*|окончан\w*|законч\w*|заверш\w*|до\s*\d)/i.test(source) && !/(?:начал\w*|начн\w*|старт\w*)/i.test(source);
        return refersToEnd ? { start: null, end: single } : { start: single, end: null };
    }
    return { start: null, end: null };
}

function applyEventTimes(state, text) {
    const p = state.project;
    syncEventDays(state);
    const parsed = parseEventTimes(text);
    if (!parsed.start && !parsed.end) return false;

    const startDate = String(p.dateStart || '').slice(0, 10);
    const endDate = String(p.dateEnd || '').slice(0, 10);
    if (!parseIsoDateTime(startDate) || !parseIsoDateTime(endDate)) return false;

    const approximate = /(?:около|примерно|приблизительно|ориентировочно|где-то|где то|наверное|вероятно|скорее всего|возможно|может(?:\s+быть)?|не уверен(?:а)?)/i.test(String(text || ''));
    state.confirmationStatus = state.confirmationStatus || {};
    let applied = false;

    let startTime = parsed.start;
    let endTime = parsed.end;

    // Если названо одно время, относим его к тому полю, где времени ещё нет.
    if (startTime && !endTime && hasDateAndTime(p.dateStart) && !hasDateAndTime(p.dateEnd) && !/(?:начал\w*|начн\w*|старт\w*)/i.test(String(text || ''))) {
        endTime = startTime; startTime = null;
    }

    if (startTime) {
        p.dateStart = `${startDate} ${startTime}`;
        p.dateStartApproximate = approximate;
        state.confirmationStatus.dateStart = approximate ? 'tentative' : 'confirmed';
        if (state.deferredFields) delete state.deferredFields.dateStart;
        applied = true;
    }

    if (endTime) {
        let finalEndDate = endDate;
        // Один день, но окончание после полуночи: «с 20:00 до 02:00».
        const effectiveStart = String(p.dateStart).match(/\s+(\d{1,2}:\d{2})$/)?.[1];
        if (p.multiDay === false && effectiveStart && endTime <= effectiveStart && Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3, 5)) <= 8 * 60 && finalEndDate === startDate) {
            finalEndDate = addDaysToIsoDate(startDate, 1) || finalEndDate;
        }
        p.dateEnd = `${finalEndDate} ${endTime}`;
        p.dateEndApproximate = approximate;
        state.confirmationStatus.dateEnd = approximate ? 'tentative' : 'confirmed';
        if (state.deferredFields) delete state.deferredFields.dateEnd;
        applied = true;
    }

    return applied;
}

// Пояснения вариантов персонала. Показываются дословно, когда клиент просит объяснить.
const PERSONNEL_OPTION_TEXTS = [
    {
        key: 'full',
        title: 'Полное обслуживание оборудования',
        body: 'Мы обеспечиваем полный цикл: доставка, монтаж, настройка, работа технических специалистов (работа на пульте управления), демонтаж и вывоз. Для небольших мероприятий это может быть один человек, который управляет всем оборудованием, для сложных - количество персонала может быть больше (звукорежиссер, художник по свету, видеоинженер, техники и т.д), Итоговое количество обслуживающего персонала определяется менеджером проекта'
    },
    {
        key: 'duty',
        title: 'Дежурный техник',
        body: 'Мы привозим, монтируем и настраиваем оборудование. На время мероприятия на площадке остаётся наш специалист, который контролирует работу техники и оперативно устраняет неисправности.\nДежурный техник не управляет оборудованием во время мероприятия, только следит за его работой.\nПодойдет если не требуется постоянное вмешательство в работу оборудования или у заказчика есть свои специалисты, способные управлять оборудованием.'
    },
    {
        key: 'mount',
        title: 'Только монтаж/демонтаж',
        body: 'Мы доставляем комплект, профессионально монтируем и настраиваем всё оборудование, передаём его по акту. Во время мероприятия заказчик самостоятельно управляет техникой. После завершения аренды мы приезжаем, демонтируем и увозим комплект'
    }
];

// Если клиент просит пояснить варианты персонала, возвращает готовый текст
// (все варианты или только названные клиентом). Иначе null.
function buildPersonnelExplanation(userText) {
    const t = String(userText || '').toLowerCase().replace(/ё/g, 'е');

    const wants = {
        full: /полн[а-я]*\s+(?:обслуж|управлен)|полное|звукореж|на\s+пульт/.test(t),
        duty: /дежурн/.test(t),
        mount: /только\s+монтаж|монтаж\s*\/\s*демонтаж|монтаж\s+и\s+демонтаж|по\s+акту/.test(t)
    };

    const explicitRequest = /(?:что\s+входит|чем\s+отлича|в\s+чем\s+разниц|разниц|что\s+значит|что\s+такое|что\s+это|расскаж|поясни|объясни|подробн|услуг|вариант|что\s+делает|что\s+включает)/.test(t);

    if (!explicitRequest && !wants.full && !wants.duty && !wants.mount) return null;

    const chosen = PERSONNEL_OPTION_TEXTS.filter(option => wants[option.key]);
    const items = chosen.length ? chosen : PERSONNEL_OPTION_TEXTS;
    const numbered = items.length === PERSONNEL_OPTION_TEXTS.length;

    return items
        .map((option, index) => `${numbered ? `${index + 1}. ` : ''}${option.title}\n${option.body}`)
        .join('\n\n');
}

// ---------- ГОТОВНОСТЬ ОТНОСИТЕЛЬНО НАЧАЛА («за час», «за 2 часа», «за день») ----------

function parseLeadMinutes(text) {
    const t = String(text || '').toLowerCase().replace(/ё/g, 'е');
    const words = { один: 1, одну: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, пару: 2, пара: 2, полтора: 1.5 };
    const num = value => (/^\d/.test(value) ? parseFloat(value.replace(',', '.')) : words[value]);
    let match;

    if (/за\s+полчаса/.test(t)) return 30;
    // Диапазон нельзя сводить к нижней границе: «за 2–3 часа» остаётся
    // предварительным ответом и передаётся менеджеру без выдуманного точного времени.
    if (/за\s+\d+\s*[-–—]\s*\d+\s*(?:час|мин)/.test(t)) return null;
    if ((match = t.match(/за\s+(\d+(?:[.,]\d+)?)\s*мин/))) return Math.round(num(match[1]));
    if ((match = t.match(/за\s+(\d+(?:[.,]\d+)?|один|одну|два|две|три|четыре|пять|шесть|пару|пара|полтора)\s*час/))) return Math.round(num(match[1]) * 60);
    if (/за\s+час(?![а-я])/.test(t)) return 60;
    if ((match = t.match(/за\s+(\d+|один|одни|два|две|три|четыре|пять|пару)\s*(?:дня|дней|суток|дн)/))) return Math.round(num(match[1]) * 1440);
    if (/за\s+(?:сутки|день|денек)(?![а-я])/.test(t)) return 1440;
    return null;
}

function applyRelativeReadiness(state, text) {
    const p = state.project;
    const lead = parseLeadMinutes(text);
    if (!lead) return false;

    const match = String(p.dateStart || '').match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})$/);
    if (!match) return false;

    const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]) - lead);
    const pad = n => String(n).padStart(2, '0');

    p.readyDate = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    p.readyDateTimeRange = null;
    p.readyChoice = 'custom';
    const approximate = /(?:около|примерно|приблизительно|ориентировочно|где-то|где то|наверное|вероятно|скорее всего|пару)/i.test(String(text || ''));
    p.readyDateApproximate = approximate;
    state.confirmationStatus = state.confirmationStatus || {};
    state.confirmationStatus.readyDate = approximate ? 'tentative' : 'confirmed';
    if (state.deferredFields) delete state.deferredFields.readyDate;
    return true;
}

const TIME_FIELDS = ['eventTimes', 'dateStartTime', 'dateEndTime', 'readyDateTime'];

function applyDirectTimeAnswer(state, expectedField, text) {
    if (expectedField === 'eventTimes') return applyEventTimes(state, text);
    if (expectedField === 'readyDateTime' && applyRelativeReadiness(state, text)) return true;
    const fieldMap = { dateStartTime: 'dateStart', dateEndTime: 'dateEnd', readyDateTime: 'readyDate' };
    const target = fieldMap[expectedField];
    if (!target) return false;
    const time = parseTimeAnswer(text);
    if (!time) return false;
    let dateOnly = String(state.project[target] || '').slice(0, 10);
    // Готовность часто привязана к дате начала мероприятия («в этот же день»).
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly) && target === 'readyDate') {
        dateOnly = String(state.project.dateStart || state.project.dateEnd || '').slice(0, 10);
    }

    // Однодневное мероприятие может фактически закончиться после полуночи.
    // Если клиент не называл отдельную дату, а время окончания раньше времени начала,
    // относим окончание к следующим календарным суткам, не меняя multiDay=false.
    if (target === 'dateEnd' && state.project.multiDay === false &&
        !parseRussianDateMentions(text).length) {
        const startValue = String(state.project.dateStart || '');
        const startMatch = startValue.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})$/);
        const startDateOnly = startMatch?.[1];
        if (startMatch && dateOnly === startDateOnly) {
            const startMinutes = Number(startMatch[2]) * 60 + Number(startMatch[3]);
            const endMinutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
            if (endMinutes < startMinutes) {
                const [year, month, day] = dateOnly.split('-').map(Number);
                const nextDay = new Date(year, month - 1, day + 1);
                const pad = value => String(value).padStart(2, '0');
                dateOnly = `${nextDay.getFullYear()}-${pad(nextDay.getMonth() + 1)}-${pad(nextDay.getDate())}`;
            }
        }
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly) || !parseIsoDateTime(dateOnly)) return false;
    state.project[target] = `${dateOnly} ${time}`;
    state.project[`${target}Approximate`] = /(?:около|примерно|приблизительно|ориентировочно|где-то|где то|наверное|вероятно|скорее всего|возможно|может(?:\s+быть)?|не уверен(?:а)?)/i.test(String(text || ''));
    state.confirmationStatus = state.confirmationStatus || {};
    state.confirmationStatus[target] = state.project[`${target}Approximate`] ? 'tentative' : 'confirmed';
    if (state.deferredFields) delete state.deferredFields[target];
    return true;
}


// ============================================================
// APPLICATION SNAPSHOT / CONFIRMATION HELPERS
// ============================================================

const QUESTION_INTENTS = ['question', 'equipment_question', 'portfolio_question', 'objection'];

// Модель иногда называет вопросом обычный ответ про оборудование («есть возможность
// подвесить»). Считаем сообщение вопросом, только если оно им и выглядит.
function looksLikeClientQuestion(text) {
    const value = String(text || '').trim();
    if (!value) return false;
    if (/\?/.test(value)) return true;
    return /^(?:а\s+)?(?:как|какой|какая|какие|какое|каком|сколько|можно|можете|можешь|есть\s+ли|что|почему|зачем|где|когда|умеете|работаете|делаете|подскажите|подскажи|расскажите|расскажи|объясните|поясните|скажите|скажи|а\s+если)(?![а-яё])/i.test(value);
}

const CONFIRM_RE = /^(?:да[,.\s]*)?(?:подтвержда[а-яё]*|подтверд[а-яё]*|всё\s+верно|все\s+верно|верно|правильно|согласен|согласна|ок|окей|хорошо|да)[\s.!]*$/i;

const EDIT_RE = /^(?:да[,.\s]*)?(?:исправить|исправлю|исправляем|изменить|поменять|поправить|редактировать|внести\s+правки|внести\s+изменения|нужно\s+(?:исправить|изменить|поправить)|хочу\s+(?:исправить|изменить|поправить|поменять|внести\s+изменения|внести\s+правки))[\s.!?]*$/i;

// Просьба создать новую заявку или начать сначала: пока поддерживается одна заявка на клиента, поэтому запрашиваем подтверждение перезапуска.
const NEW_APPLICATION_RE = /(?:нов(?:ую|ая)\s+заявк|ещ[её]\s+одн[ауе]?\s+заявк|другую\s+заявк|созда(?:ть|дим)\s+(?:новую|другую|ещ[её]\s+одну)\s+заявк|оформ(?:ить|им)\s+(?:новую|другую|ещ[её]\s+одну)\s+заявк|нов(?:ый|ого)\s+проект|друг(?:ой|ого)\s+проект)/i;

// Клиент просит именно перезапустить/сбросить текущую заявку.
const RESTART_RE = /(?:начать\s+(?:всё\s+|все\s+)?заново|начни(?:те)?\s+заново|начинай(?:те)?\s+заново|начинаем\s+заново|полностью\s+заново|мне\s+надо\s+(?:всё\s+)?заново|начать\s+с\s+(?:самого\s+начала|нуля)|давай(?:те)?\s+(?:вообще\s+)?(?:начн[её]м\s+)?(?:с\s+самого\s+начала|сначала|заново)|давайте\s+начн[её]м\s+(?:сначала|заново))/i;

// Ответ на вопрос «продолжить или начать заново?»: здесь можно трактовать шире.
const RESTART_ANSWER_RE = /(?<![а-яё])(?:нов[а-яё]*|заново|сначала|с\s+самого\s+начала|с\s+нуля|сброс[а-яё]*|очисти[а-яё]*)/i;
const CONTINUE_RE = /(?:продолж[а-яё]*|оставь(?:те)?\s+(?:как\s+есть|всё)|не\s+(?:надо|нужно)\s+(?:заново|сбрасывать))/i;

// Просьба восстановить именно предыдущую/старую заявку. Не срабатывает на обычные вопросы по текущей заявке.
const RESTORE_OLD_APPLICATION_RE = /(?:(?:вернись|вернитесь|вернемся|вернёмся|вернуться|возвращаемся|давай(?:те)?\s+верн[её]мся)\s+(?:обратно\s+)?к\s+(?:(?:стар[а-яё]*|предыдущ[а-яё]*|прошл[а-яё]*)\s+)?заявк|(?:вернись|вернитесь|вернемся|вернёмся|вернуться|возвращаемся|давай(?:те)?\s+верн[её]мся)\s+к\s+(?:ней|ней\s+же|той)|(?:вернись|вернитесь|вернемся|вернёмся|вернуться|возвращаемся)\s+к\s+(?:№|номеру)\s*[A-ZА-Я0-9/-]+|восстанов[а-яё]*.{0,50}(?:стар[а-яё]*|предыдущ[а-яё]*|прошл[а-яё]*|заявк)|откро[йи]\s+(?:стар[а-яё]*|предыдущ[а-яё]*|прошл[а-яё]*)\s+заявк|продолж[а-яё]*\s+(?:стар[а-яё]*|предыдущ[а-яё]*|прошл[а-яё]*)\s+заявк|найти\s+(?:стар[а-яё]*|предыдущ[а-яё]*|прошл[а-яё]*)\s+заявк|(?:видишь|видите|есть\s+ли|покажи|покажите).{0,35}(?:стар[а-яё]*|предыдущ[а-яё]*|прошл[а-яё]*)\s+заявк|(?:стар[а-яё]*|предыдущ[а-яё]*|прошл[а-яё]*)\s+заявк.{0,30}(?:№|номер)\s*[A-ZА-Я0-9/-]+|заявк[ауе]?\s*(?:№|номер)\s*[A-ZА-Я0-9/-]+)/i;

// Название блока при исправлении: «дату начала и готовность», «адрес», «монтаж».
const EDIT_BLOCK_KEYWORDS = [
    ['dates', /(?:дат[а-яё]*|врем[а-яё]*|готовност[а-яё]*|начал[а-яё]*|окончани[а-яё]*|календар[а-яё]*)/i],
    ['venue', /(?:адрес[а-яё]*|площадк[а-яё]*|этаж[а-яё]*|лифт[а-яё]*|мест[а-яё]*)/i],
    ['equipment', /(?:оборудовани[а-яё]*|звук[а-яё]*|свет[а-яё]*|экран[а-яё]*|led|сцен[а-яё]*)/i],
    ['service', /(?:персонал[а-яё]*|монтаж[а-яё]*|демонтаж[а-яё]*)/i]
];

function applicationSnapshot(state) {
    const optional = state.optional || {};
    return JSON.stringify({
        project: state.project,
        deferredFields: state.deferredFields,
        confirmationStatus: state.confirmationStatus,
        optional: { budget: optional.budget, extra: optional.extra, contacts: optional.contacts },
        contacts: state.client ? state.client.contacts : ''
    });
}

function hasApplicationProgress(state) {
    const p = state && state.project;
    if (!p) return false;
    return Boolean(
        state.confirmation?.status === 'confirmed' ||
        p.eventType ||
        (Array.isArray(p.equipment) && p.equipment.length) ||
        p.dateStart ||
        p.location ||
        p.personnel ||
        p.guestCount
    );
}

function applyOptionalAnswer(state, step, text) {
    const optional = ensureOptional(state);
    const value = String(text || '').trim();
    if (step === 'contacts' && (state.client?.contacts || state.client?.company)) {
        if (/^(?:у\s+тебя|у\s+вас|ты|вы).{0,80}(?:есть|сохранен|сохранён).{0,40}(?:телефон|номер)|(?:мой|наш)\s+(?:телефон|номер).{0,30}(?:есть|сохранен|сохранён)/i.test(value)) {
            return 'saved_contact_info';
        }
        if (/^(?:да|верно|актуальн[аоы]?|всё верно|все верно|правильно|подтверждаю)[.!\s]*$/i.test(value)) {
            if (state.client.contacts && state.client.company) {
                optional[step] = 'done';
                return 'done';
            }
            // Первое подтверждение фиксирует уже сохранённые контакты и оставляет
            // один недостающий необязательный контакт. Повторное «верно» означает,
            // что клиент не хочет добавлять второй контакт: завершаем шаг, не зацикливаясь.
            if (optional[step] === 'confirmed_partial') {
                optional[step] = 'done';
                return 'done';
            }
            optional[step] = 'confirmed_partial';
            return 'confirmed_partial';
        }
        if (/^(?:нет|не актуальн[аоы]?|изменил[оа]?сь|другой номер)\b/i.test(value)) {
            const replacement = value.replace(/^(?:нет|не актуальн[аоы]?|изменил[оа]?сь|другой номер)[,.:;\s-]*/i, '').trim();
            if (replacement && /\d/.test(replacement)) {
                state.client.contacts = replacement;
                optional[step] = 'pending';
                return 'done';
            }
            state.client.contacts = '';
            state.client.company = '';
            optional[step] = null;
            return 'need_new_contact';
        }
    }
    const skip = value.length <= 30 &&
        /^(?:нет|ничего|пропусти[а-яё]*|пропуск|пока\s+нет|не\s+знаю|не\s+хочу|не\s+надо|не\s+нужно|позже|потом|без\s+[а-яё]+|-)(?:[\s,.!]|$)/i.test(value);

    if (skip) {
        optional[step] = 'skipped';
        return 'skipped';
    }

    // Похоже на номер телефона, но цифр мало («+37529»): просим указать полностью.
    if (step === 'contacts' && /^[+\d\s()\-]+$/.test(value) && value.replace(/\D/g, '').length < 9) {
        return 'invalid';
    }

    if (step === 'budget') {
        state.project.budget = value;
    } else if (step === 'extra') {
        state.project.additionalInfo = state.project.additionalInfo
            ? `${state.project.additionalInfo}; ${value}`
            : value;
    } else if (step === 'contacts') {
        state.client.contacts = value;
        const company = extractEventNameFromText(value);
        if (company) {
            state.client.company = company;
        }
    }

    optional[step] = 'done';
    return 'done';
}

function confirmApplication(state) {
    ensureStateExtras(state);
    state.confirmation.status = 'confirmed';
    state.confirmation.editBlock = null;
    refreshApplicationCode(state);

    const text = `✅ Клиент подтвердил заявку № ${state.applicationCode}.\n\nСпасибо! Менеджер MLK подготовит коммерческое предложение в рабочие дни: Пн–Пт, 9:00–17:00. Если захотите что-то изменить, просто напишите.`;

    addHistory(state, 'assistant', text);
    return prepareResult(state, text, 'confirmation');
}

// Кнопки подтверждения, исправления и «продолжить» после /start.
async function handleControlAction(state, normalized, initialGreeting) {
    ensureStateExtras(state);

    const tag = normalized.tag;
    const value = normalized.value;
    state.pendingRestart = false;
    const withGreeting = result => {
        if (initialGreeting) result.text = `${initialGreeting}\n\n${result.text}`;
        return result;
    };

    if (tag === 'restart_confirm') {
        addHistory(state, 'user', 'Продолжить заявку');

        // Подтверждённая заявка уже полностью оформлена: не возвращаем клиента
        // в квалификацию, а оставляем текущую заявку контекстом для вопросов и правок.
        if (state.confirmation?.status === 'confirmed') {
            const text = 'Хорошо, продолжаем работу с текущей подтверждённой заявкой. Если нужно что-то уточнить или изменить, просто напишите.';
            addHistory(state, 'assistant', text);
            return withGreeting(prepareResult(state, text, 'question'));
        }

        const question = buildControlledQuestion(state);
        const text = ['Хорошо, продолжаем.', question].filter(Boolean).join('\n\n');
        addHistory(state, 'assistant', text);
        return withGreeting(prepareResult(state, text, 'qualification'));
    }

    if (tag === 'confirm_application') {

        if (!isApplicationComplete(state)) {
            const question = buildControlledQuestion(state);
            const text = question || 'Давайте сначала закончим заявку.';
            addHistory(state, 'assistant', text);
            return withGreeting(prepareResult(state, text, 'qualification'));
        }

        if (value === 'yes') {
            addHistory(state, 'user', 'Подтверждаю заявку');
            return withGreeting(confirmApplication(state));
        }

        addHistory(state, 'user', 'Хочу исправить заявку');
        state.confirmation.status = 'editing';
        state.confirmation.editBlock = null;
        const text = 'Что хотите изменить? Выберите раздел или просто напишите, что нужно поправить.';
        addHistory(state, 'assistant', text);
        return withGreeting(prepareResult(state, text, 'correction'));
    }

    if (tag === 'edit_block') {

        if (value === 'back') {
            addHistory(state, 'user', 'Назад к заявке');
            state.confirmation.status = 'awaiting';
            state.confirmation.editBlock = null;
            const text = buildClientSummary(state);
            addHistory(state, 'assistant', text);
            return withGreeting(prepareResult(state, text, 'qualification'));
        }

        const block = EDIT_BLOCKS[value];
        if (block) {
            addHistory(state, 'user', `Исправить: ${block.label}`);
            state.confirmation.status = 'editing';
            state.confirmation.editBlock = value;
            addHistory(state, 'assistant', block.prompt);
            return withGreeting(prepareResult(state, block.prompt, 'correction'));
        }
    }

    return null;
}


// ============================================================
// VALIDATE QUICK REPLY AGAINST CURRENT SALES STEP
// ============================================================
// Telegram inline keyboards can remain visible in a client's chat history.
// A callback from an old keyboard must not overwrite a newer answer.
// This guard applies only to qualification quick replies; explicit edit flows
// and control actions keep their existing behavior.
function getExpectedActionForQuickReplyTag(tag) {
    const map = {
        ask_format: 'ask_format',
        ask_level: 'ask_level',
        ask_personnel: 'ask_personnel',
        ask_place: 'ask_place',
        ask_lift: 'ask_lift',
        ask_equipment: 'ask_equipment',
        ask_sound_rider: 'ask_sound_rider',
        ask_light_fixtures: 'ask_light_fixtures',
        ask_mount: 'ask_mount',
        ask_demount: 'ask_demount',
        ask_days: 'ask_days',
        ask_ready_choice: 'ask_ready_choice'
    };
    return map[tag] || null;
}

function isStaleQualificationAction(state, message) {
    if (!message || message.type !== 'action') return false;
    if (state?.confirmation?.status === 'editing' || state?.stage === 'editing') return false;
    const expectedTag = getExpectedActionForQuickReplyTag(message.tag);
    if (!expectedTag) return false;
    const currentAction = calculateMissing(state)[0]?.action || null;
    return currentAction !== expectedTag;
}

// ============================================================
// PROCESS SALES MESSAGE
// ============================================================

async function processSalesMessageInner(
    clientId,
    message,
    internalOptions = {}
) {

    const normalized =
        normalizeMessage(
            message
        );


    // --------------------------------------------------------
    // CLIENT NAME
    // --------------------------------------------------------

    const clientName =
        normalized.clientName ||
        '';


    // --------------------------------------------------------
    // GET STATE
    // --------------------------------------------------------

    let state =
        await hydrateSalesState(
            clientId,
            clientName
        );

    ensureStateExtras(state);

    // --------------------------------------------------------
    // NEXT CALENDAR DAY: ASK WHETHER TO CONTINUE OR RESTART
    // --------------------------------------------------------
    // Не запускаем DeepSeek и не меняем квалификацию до выбора клиента.
    // Входящие сообщения (включая файлы) сохраняются в state JSON и будут
    // обработаны по порядку после нажатия одной из двух кнопок.
    const todayInMinsk = getMinskCalendarDate();

    // Разрешаем выбрать текстом, если клиент не нажимает inline-кнопку.
    // Вопросы и произвольные сообщения не считаем выбором — они остаются в очереди.
    if (
        !internalOptions.skipDayGate &&
        normalized.type === 'text' &&
        Array.isArray(state.pendingDayMessages) &&
        state.pendingDayMessages.length > 0 &&
        !looksLikeClientQuestion(normalized.text)
    ) {
        const typedChoice = String(normalized.text || '').trim();
        const wantsRestart = RESTART_RE.test(typedChoice) || RESTART_ANSWER_RE.test(typedChoice);
        const wantsContinue = CONTINUE_RE.test(typedChoice) && !wantsRestart;
        if (wantsRestart || wantsContinue) {
            normalized.type = 'action';
            normalized.tag = 'restart_confirm';
            normalized.value = wantsRestart ? 'restart' : 'continue';
        }
    }

    const isClientPayload = normalized.type === 'text' || normalized.type === 'file';

    if (!internalOptions.skipDayGate && isClientPayload) {
        const existingPending = Array.isArray(state.pendingDayMessages)
            ? state.pendingDayMessages
            : [];
        const lastClientAt = getLastClientMessageAt(state);
        const lastClientDate = lastClientAt ? getMinskCalendarDate(lastClientAt) : null;
        const hasPriorContext = state.history.length > 0 || Boolean(lastClientAt);

        if (hasPriorContext && (existingPending.length || (lastClientDate && lastClientDate !== todayInMinsk))) {
            state.pendingDayMessages = [...existingPending, normalized];
            state.pendingDayPromptDate = todayInMinsk;
            state.lastClientMessageAt = new Date().toISOString();
            state.pendingRestart = false;

            const promptText = 'С возвращением! Хотите продолжить наш предыдущий диалог с сохранёнными данными или начать заново?';
            if (!existingPending.length) {
                addHistory(state, 'assistant', promptText);
            }
            state.updatedAt = new Date().toISOString();
            await persistSalesState(state);
            return buildNextDayPromptResult(state, promptText);
        }

        // Фиксируем первое сообщение тоже: это позволит распознать возвращение
        // на следующий день, даже если первое сообщение было только приветствием.
        state.lastClientMessageAt = new Date().toISOString();
    }

    // --------------------------------------------------------
    // RESOLVE NEXT-DAY CHOICE AND REPLAY QUEUED MESSAGES
    // --------------------------------------------------------
    if (
        normalized.type === 'action' &&
        normalized.tag === 'restart_confirm' &&
        Array.isArray(state.pendingDayMessages) &&
        state.pendingDayMessages.length > 0
    ) {
        const queuedMessages = state.pendingDayMessages.slice();
        const lastClientMessageAt = state.lastClientMessageAt || new Date().toISOString();
        const selectedChoice = state.pendingDayChoice || normalized.value;
        state.pendingDayChoice = selectedChoice;
        state.lastClientMessageAt = lastClientMessageAt;
        await persistSalesState(state);

        let prefixText = '';
        if (selectedChoice === 'restart') {
            if (state.pendingDayRestartApplied !== true) {
                const startResult = await processStart(
                    clientId,
                    clientName,
                    { force: true, dayPromptRestart: true }
                );
                prefixText = String(startResult?.text || '').trim();
                state = await hydrateSalesState(clientId, clientName);
                ensureStateExtras(state);
            }
            // processStart сохраняет очередь и признак применения сброса
            // атомарно вместе с новой заявкой в одном JSON state.
            state.lastClientMessageAt = lastClientMessageAt;
            state.pendingDayChoice = 'restart';
            state.pendingDayRestartApplied = true;
            await persistSalesState(state);
        } else {
            if (state.pendingDayChoiceRecorded !== true) {
                addHistory(state, 'user', 'Продолжить текущий диалог');
                state.pendingDayChoiceRecorded = true;
                await persistSalesState(state);
            }
        }

        const replayResults = [];
        let lastReplayResult = null;
        for (const queuedMessage of queuedMessages) {
            lastReplayResult = await processSalesMessageInner(
                clientId,
                queuedMessage,
                { skipDayGate: true }
            );
            if (lastReplayResult?.text) replayResults.push(String(lastReplayResult.text).trim());
        }

        const latestState = await hydrateSalesState(clientId, clientName);
        latestState.pendingDayMessages = [];
        latestState.pendingDayPromptDate = null;
        latestState.pendingDayChoice = null;
        latestState.pendingDayChoiceRecorded = false;
        latestState.pendingDayRestartApplied = false;
        latestState.lastDayPromptResolvedDate = todayInMinsk;
        latestState.lastClientMessageAt = lastClientMessageAt;
        await persistSalesState(latestState);

        return {
            ...(lastReplayResult || {}),
            text: [prefixText, ...replayResults].filter(Boolean).join('\n\n'),
            project: latestState.project,
            missing: calculateMissing(latestState),
            stage: latestState.stage,
            confirmationStatus: latestState.confirmation.status,
            managerSummary: lastReplayResult?.managerSummary || null
        };
    }

    // Повторная доставка/повторное нажатие уже обработанной кнопки
    // не должна повторно сбрасывать заявку или добавлять фиктивные ответы.
    if (
        normalized.type === 'action' &&
        normalized.tag === 'restart_confirm' &&
        !state.pendingRestart &&
        state.lastDayPromptResolvedDate === todayInMinsk &&
        !(Array.isArray(state.pendingDayMessages) && state.pendingDayMessages.length)
    ) {
        return {
            text: '', actions: [], project: state.project,
            missing: calculateMissing(state), stage: state.stage,
            intent: 'control', readyForManager: false,
            confirmationStatus: state.confirmation.status, managerSummary: null
        };
    }

    // --------------------------------------------------------
    // START
    // --------------------------------------------------------

    if (
        normalized.type === 'start'
    ) {

        return await processStart(
            clientId,
            clientName
        );
    }

    if (
        normalized.type === 'action' &&
        normalized.tag === 'restart_confirm' &&
        normalized.value === 'restart'
    ) {

        return await processStart(
            clientId,
            clientName,
            { force: true }
        );
    }

    if (isStaleQualificationAction(state, normalized)) {
        const currentQuestion = buildControlledQuestion(state);
        const staleText = currentQuestion
            ? `Эти кнопки уже неактуальны.

${currentQuestion}`
            : 'Эти кнопки уже неактуальны. Пожалуйста, продолжите с актуального вопроса.';
        addHistory(state, 'assistant', staleText);
        state.updatedAt = new Date().toISOString();
        await persistSalesState(state);
        return prepareResult(state, staleText, 'clarification');
    }

    if (normalized.type === 'action' && normalized.tag === 'start_file_intake') {
        state.intakeMode = true;
        state.stage = 'file_intake';
        const text = 'Хорошо, переходим к приёму материалов. Отправьте ТЗ, райдер, схему или другие файлы. Можно прислать несколько сообщений подряд. Когда будете готовы обсудить проект, нажмите кнопку ниже.';
        addHistory(state, 'user', 'Выбрал «Отправить ТЗ / файлы»');
        addHistory(state, 'assistant', text);
        state.updatedAt = new Date().toISOString();
        await persistSalesState(state);
        return { text, actions: [{ type: 'quick_reply', tag: 'discuss_project' }], project: state.project, missing: calculateMissing(state), stage: 'file_intake', intent: 'file_intake', readyForManager: false, confirmationStatus: state.confirmation.status, managerSummary: buildManagerSummary(state) };
    }

    try {

        // --------------------------------------------------------
        // FIRST REAL MESSAGE
        // --------------------------------------------------------

        let initialGreeting =
            null;


        if (
            state.history.length === 0
        ) {

            const startResult =
                await processStart(
                    clientId,
                    clientName,
                    {
                        compactGreeting: isSubstantiveInitialMessage(normalized)
                    }
                );

            initialGreeting =
                startResult.text;

            // Если первое сообщение клиента — только приветствие,
            // не обрабатываем его как ответ на приветствие Дмитрия.
            // processStart уже сохранил и подготовил стартовое сообщение.
            if (isGreetingOnlyMessage(normalized)) {
                return startResult;
            }

            state =
                await hydrateSalesState(
                    clientId,
                    clientName
                );
        }


        // --------------------------------------------------------
        // FILE
        // --------------------------------------------------------

        if (
            normalized.type === 'file'
        ) {

            const fileText =
                await processFileMessage(
                    state,
                    normalized
                );

            cleanDependentFields(state);

            let text = fileText;

            // Отдельный режим приёма материалов остаётся прежним:
            // только подтверждаем файл и предлагаем кнопку «Обсудить проект».
            // В активной квалификации после подтверждения файла сразу задаём
            // следующий незакрытый вопрос — клиенту не нужно писать повторно.
            if (!state.intakeMode) {
                const nextQuestion = buildControlledQuestion(state);
                if (nextQuestion) {
                    const optionalStep = calculateMissing(state).length
                        ? null
                        : getPendingOptionalStep(state);
                    if (optionalStep) state.optional.asked = optionalStep;
                    text = `${fileText}\n\n${nextQuestion}`;
                }
            }

            addHistory(state, 'assistant', text);
            const result = prepareResult(state, text, state.intakeMode ? 'file_intake' : 'qualification');
            if (state.intakeMode) {
                result.actions = [{ type: 'quick_reply', tag: 'discuss_project' }];
                result.stage = 'file_intake';
            }

            if (
                initialGreeting
            ) {

                result.text =
                    `${initialGreeting}\n\n${result.text}`;
            }

            return result;
        }


        // --------------------------------------------------------
        // ACTION
        // --------------------------------------------------------

        let userText = '';


        // --------------------------------------------------------
        // CONFIRM / EDIT / CONTINUE BUTTONS
        // --------------------------------------------------------

        if (
            normalized.type === 'action' &&
            ['confirm_application', 'edit_block', 'restart_confirm'].includes(normalized.tag)
        ) {

            const controlResult =
                await handleControlAction(
                    state,
                    normalized,
                    initialGreeting
                );

            if (controlResult) {
                return controlResult;
            }
        }


        // --------------------------------------------------------
        // START DISCUSSION FROM START MENU
        // --------------------------------------------------------

        if (
            normalized.type === 'action' &&
            normalized.tag === 'discuss_project'
        ) {

            state.intakeMode = false;
            addHistory(
                state,
                'user',
                'Обсудить проект'
            );

            const question =
                buildControlledQuestion(
                    state
                );


addHistory(
    state,
    'assistant',
    question
);

            return prepareResult(
                state,
                initialGreeting
                    ? `${initialGreeting}\n\n${question}`
                    : question,
                'qualification'
            );
        }


        // --------------------------------------------------------
        // УСТАРЕВШИЕ КНОПКИ КАЛЕНДАРЯ
        // --------------------------------------------------------
        // Календарь и выбор времени остаются в чате после ответа. Если клиент нажмёт
        // их позже (например, время начала вместо ответа про окончание), игнорируем
        // нажатие и повторяем актуальный вопрос.

        if (
            normalized.type === 'action' &&
            ['ask_date_start', 'ask_date_end', 'ask_ready_date'].includes(normalized.tag)
        ) {

            const expectedAction = calculateMissing(state)[0]?.action || null;

            if (expectedAction !== normalized.tag) {

                const currentQuestion = buildControlledQuestion(state);

                const staleText = currentQuestion
                    ? `Эти кнопки уже неактуальны.\n\n${currentQuestion}`
                    : 'Эти кнопки уже неактуальны.';

                addHistory(state, 'assistant', staleText);

                return prepareResult(state, staleText, 'clarification');
            }
        }

        const applicationBeforeMessage = applicationSnapshot(state);

        // --------------------------------------------------------
        // OTHER ACTIONS
        // --------------------------------------------------------

        if (
            normalized.type === 'action'
        ) {

            userText =
                actionToText(
                    normalized
                );

            const applied =
                applyAction(
                    state,
                    normalized
                );

            if (
                applied
            ) {
                userText =
                    applied;
            }

        } else {

            userText =
                normalized.text ||
                '';
        }


        // --------------------------------------------------------
        // EMPTY
        // --------------------------------------------------------

        if (!userText) {

            const fallback =
                buildControlledQuestion(
                    state
                );


            return {

                text:
                    initialGreeting
                        ? `${initialGreeting}\n\n${fallback}`
                        : fallback,

                actions:
                    getActions(
                        state
                    ),

                project:
                    state.project,

                missing:
                    calculateMissing(
                        state
                    ),

                stage:
                    state.stage,

                intent:
                    'other',

                readyForManager:
                    false,

                managerSummary:
                    null
            };
        }


        // --------------------------------------------------------
        // ADD USER HISTORY
        // --------------------------------------------------------

        addHistory(
            state,
            'user',
            userText
        );

        if (state.intakeMode && normalized.type !== 'action') {
            const intakeText = 'Сообщение получил. Можете продолжать отправлять материалы. Когда захотите перейти к обсуждению проекта, нажмите кнопку «Обсудить проект».';
            addHistory(state, 'assistant', intakeText);
            state.updatedAt = new Date().toISOString();
            await persistSalesState(state);
            return { text: intakeText, actions: [{ type: 'quick_reply', tag: 'discuss_project' }], project: state.project, missing: calculateMissing(state), stage: 'file_intake', intent: 'file_intake', readyForManager: false, confirmationStatus: state.confirmation.status, managerSummary: buildManagerSummary(state) };
        }

        // В текущей архитектуре хранится только одна запись заявки на клиента.
        // Не изображаем восстановление старой заявки и не отправляем такой запрос
        // в квалификацию, где он мог бы быть ошибочно принят за новые данные.
        if (normalized.type !== 'action' && RESTORE_OLD_APPLICATION_RE.test(userText)) {
            const text = 'Я могу видеть сведения о прошлой заявке, которые остались в истории нашей переписки, но это не означает, что сама заявка сохранена в системе как отдельная запись. Сейчас я не могу восстановить её состояние или продолжить работу с ней. Если нужно вернуться к той заявке или внести в неё изменения, передам этот запрос специалисту MLK.';
            addHistory(state, 'assistant', text);
            state.updatedAt = new Date().toISOString();
            await persistSalesState(state);
            return {
                text,
                actions: state.pendingRestart ? [makeButtonsAction('restart_confirm', [
                    { text: 'Продолжить', value: 'continue' },
                    { text: 'Начать заново', value: 'restart' }
                ])] : [],
                project: state.project,
                missing: calculateMissing(state),
                stage: state.stage,
                intent: 'question',
                readyForManager: false,
                confirmationStatus: state.confirmation.status,
                managerSummary: null
            };
        }


        // --------------------------------------------------------
        // AI EXTRACTION
        // --------------------------------------------------------

        // Если данные пришли через кнопку,
        // applyAction() уже записал точное значение.
        // Повторно отправлять его в AI extraction нельзя:
        // AI может ошибочно добавить другие поля.

        const isAction =
            normalized.type === 'action';

        // Короткое «так давай» означает продолжить квалификацию.
        // Это не ответ на текущее поле и не вопрос клиента: не отправляем фразу
        // в extraction, а сразу задаём следующий контролируемый вопрос.
        const isQualificationContinueCommand =
            !isAction &&
            /^(?:ну\s+)?так\s+давай[.!\s]*$/i.test(userText.trim()) &&
            calculateMissing(state).length > 0;


        let suppressControlledQuestion = false;
        let endDateCorrectionRequest = false;
        let dateStartCorrectionRequest = false;
        let ambiguousEndDateRequest = false;
        let liftDimensionsLaterRequest = false;
        let deterministicAssistantText = isQualificationContinueCommand ? 'Хорошо, продолжим.' : '';
        let projectorAlternativeNotice = false;
        let extractionFailed = false;
        let optionalHandled = false;
        let skipPreserve = false;
        let fixedAck = isQualificationContinueCommand;
        let silentAck = false;

        // Отказ от звукового райдера приходит штатной кнопкой.
        // Для такого ответа не вызываем DeepSeek: он иногда повторяет
        // вопрос о бэклайне дважды и обрывает перечисление на «и т.».
        if (
            isAction &&
            normalized.tag === 'ask_sound_rider' &&
            normalized.value === 'no'
        ) {
            deterministicAssistantText = 'Понял, звуковой райдер не требуется.';
            fixedAck = true;
        }


        // --------------------------------------------------------
        // ТЕКСТОВЫЕ ОТВЕТЫ НА КНОПКИ (если клиент пишет вместо нажатия)
        // --------------------------------------------------------

        if (!isAction && state.pendingRestart) {

            const answerText = userText.trim();

            // Клиент задаёт вопрос вместо ответа («а смогу восстановить по номеру?»): отвечаем на него,
            // а вопрос про «продолжить или начать заново» остаётся в силе.
            if (looksLikeClientQuestion(answerText)) {
                state.pendingRestart = true;
            }

            const wantsRestart = !looksLikeClientQuestion(answerText) && (RESTART_RE.test(answerText) || RESTART_ANSWER_RE.test(answerText));
            const wantsContinue = CONTINUE_RE.test(answerText) && !wantsRestart && !looksLikeClientQuestion(answerText);

            if (wantsRestart) {
                state.pendingRestart = false;
                return await processStart(clientId, clientName, { force: true });
            }

            if (wantsContinue) {
                state.pendingRestart = false;
                const resumed = await handleControlAction(
                    state,
                    { tag: 'restart_confirm', value: 'continue' },
                    initialGreeting
                );
                if (resumed) return resumed;
            }

            // Неизвестный ответ не отменяет ожидающее подтверждение и не попадает
            // в извлечение полей заявки (например, «добавь звук» не является выбором).
            if (!looksLikeClientQuestion(answerText)) {
                const text = 'Пожалуйста, выберите, что сделать с текущей заявкой: продолжить или начать заново.';
                addHistory(state, 'assistant', text);
                await persistSalesState(state);
                return {
                    text,
                    actions: [makeButtonsAction('restart_confirm', [
                        { text: 'Продолжить', value: 'continue' },
                        { text: 'Начать заново', value: 'restart' }
                    ])],
                    project: state.project,
                    missing: calculateMissing(state),
                    stage: state.stage,
                    intent: 'greeting',
                    readyForManager: false,
                    confirmationStatus: state.confirmation.status,
                    managerSummary: null
                };
            }
        }

        if (
            !isAction &&
            userText.length <= 80 &&
            hasApplicationProgress(state) &&
            (NEW_APPLICATION_RE.test(userText) || RESTART_RE.test(userText)) &&
            !state.pendingRestart
        ) {

            // Просьба создать новую заявку или начать текущую заново:
            // без многозаявочности оба намерения ведут к одному безопасному подтверждению сброса.
            state.pendingRestart = true;

            const confirmText =
                'Понял. Если начать заново, данные текущей заявки будут сброшены. Начать новую заявку или продолжить текущую?';

            addHistory(state, 'assistant', confirmText);

            return {
                text: confirmText,
                actions: [
                    makeButtonsAction('restart_confirm', [
                        { text: 'Начать заново', value: 'restart' },
                        { text: 'Продолжить', value: 'continue' }
                    ])
                ],
                project: state.project,
                missing: calculateMissing(state),
                stage: state.stage,
                intent: 'greeting',
                readyForManager: false,
                confirmationStatus: state.confirmation.status,
                managerSummary: null
            };
        }

        if (!isAction && isApplicationComplete(state) && ['awaiting', 'confirmed'].includes(state.confirmation.status) && EDIT_RE.test(userText.trim())) {

            const editResult = await handleControlAction(
                state,
                { tag: 'confirm_application', value: 'edit' },
                initialGreeting
            );
            if (editResult) return editResult;
        }

        if (
            !isAction &&
            state.confirmation.status === 'editing' &&
            !state.confirmation.editBlock &&
            userText.length <= 60 &&
            !/\d/.test(userText)
        ) {

            const matched = EDIT_BLOCK_KEYWORDS.filter(([, re]) => re.test(userText));

            if (matched.length) {

                const blockResult = await handleControlAction(
                    state,
                    { tag: 'edit_block', value: matched[0][0] },
                    initialGreeting
                );
                if (blockResult) return blockResult;
            }
        }


        // --------------------------------------------------------
        // ПОДТВЕРЖДЕНИЕ ЗАЯВКИ ТЕКСТОМ («подтверждаю», «всё верно»)
        // --------------------------------------------------------

        if (
            !isAction &&
            state.confirmation.status === 'awaiting' &&
            CONFIRM_RE.test(userText.trim()) &&
            isApplicationComplete(state)
        ) {

            const confirmed = confirmApplication(state);

            if (initialGreeting) {
                confirmed.text = `${initialGreeting}\n\n${confirmed.text}`;
            }

            return confirmed;
        }


        // --------------------------------------------------------
        // INTENT: определяем ДО извлечения данных, чтобы вопрос клиента
        // не записывался как ответ на поле воронки.
        // --------------------------------------------------------

        let intent =
            'qualification';

        if (!isAction && !isQualificationContinueCommand) {

            try {

                intent =
                    await detectIntent(
                        state,
                        userText
                    );

            } catch (error) {

                console.warn(
                    '⚠️ Sales Engine intent error:',
                    error.message
                );
            }
        }

        const isQuestionIntent =
            QUESTION_INTENTS.includes(intent) &&
            looksLikeClientQuestion(userText);

        const skipExtraction =
            isQualificationContinueCommand ||
            intent === 'out_of_scope' ||
            (intent === 'greeting' && isGreetingOnlyMessage(userText));


        // --------------------------------------------------------
        // НЕОБЯЗАТЕЛЬНЫЕ ВОПРОСЫ (бюджет, «что-то добавить?», контакты)
        // --------------------------------------------------------

        const pendingOptional =
            getPendingOptionalStep(state);

        if (
            !isAction &&
            pendingOptional &&
            state.optional.asked === pendingOptional &&
            (['qualification', 'other'].includes(intent) ||
                (pendingOptional === 'extra' && !looksLikeClientQuestion(userText) && !['manager_request', 'out_of_scope'].includes(intent)) ||
                (intent === 'manager_request' && pendingOptional === 'extra') ||
                (intent === 'question' && pendingOptional === 'contacts' && /(?:телефон|номер|у тебя|у вас|сохранен|сохранён)/i.test(userText)))
        ) {

            const outcome =
                applyOptionalAnswer(
                    state,
                    pendingOptional,
                    userText
                );

            if (outcome === 'skipped') {
                // Клиент ничего не ввёл: подтверждение не нужно, сразу следующий вопрос.
                silentAck = true;
            } else {
                deterministicAssistantText = outcome === 'invalid'
                    ? 'Похоже, номер указан не полностью. Напишите его целиком или «пропустить». '
                    : outcome === 'need_new_contact'
                        ? 'Хорошо, укажите актуальный телефон и, если нужно, название компании.'
                        : outcome === 'saved_contact_info'
                            ? `Да, у меня сохранён ваш телефон: ${state.client.contacts || 'не указан'}.`
                            : outcome === 'confirmed_partial'
                                ? 'Хорошо, сохранённые контактные данные оставляем.'
                                : 'Записал.';
                fixedAck = true;
            }

            // Неполный номер: повторяем только эту просьбу, без длинного вопроса.
            if (outcome === 'invalid') suppressControlledQuestion = true;

            optionalHandled = true;
        }

        // Клиент просит пояснить варианты персонала: отвечаем утверждённым текстом MLK.
        if (!isAction && isQuestionIntent && !optionalHandled) {

            const currentField = calculateMissing(state)[0]?.field || null;

            if (currentField === 'personnel' || currentField === 'personnelDetails') {

                const explanation = buildPersonnelExplanation(userText);

                if (explanation) deterministicAssistantText = explanation;
            }
        }

        // Проекторы не входят в услуги MLK. Не оставляем это решение на усмотрение LLM:
        // клиент должен получить ясный ответ, а не обещание «рассмотреть проектор».
        if (!isAction && isProjectorRequestInLedContext(userText, state, calculateMissing(state)[0]?.field || null)) {
            projectorAlternativeNotice = true;
            const projectorNotice = 'Уточню важный момент: MLK не предоставляет проекторы, поэтому заменить LED-экран проектором мы не сможем. Если LED-экран вам подходит, продолжим уточнять его параметры.';
            deterministicAssistantText = deterministicAssistantText
                ? `${deterministicAssistantText}\n\n${projectorNotice}`
                : projectorNotice;
        }

        if (
            isAction &&
            normalized.tag === 'optional_skip'
        ) {

            silentAck = true;
        }


        if (!isAction && !skipExtraction && !optionalHandled) {

            let expectedField = null;
            let expectedValueBefore = undefined;
            suppressControlledQuestion = isConversationalMetaMessage(userText);
            const datesBefore = {
                dateStart: state.project.dateStart,
                dateEnd: state.project.dateEnd,
                readyDate: state.project.readyDate,
                mountTime: state.project.mountTime
            };

            try {

                // Сначала определяем, какой вопрос сейчас ожидает
                // Sales Engine. Это нужно ДО extraction.
                // Для вопроса клиента ожидаемого поля нет: ответ на вопрос не должен
                // попадать в поле воронки.
                expectedField = (isQuestionIntent || ['equipment', 'other'].includes(state.confirmation.editBlock))
                    ? null
                    : (calculateMissing(state)[0]?.field || inferCorrectionField(state, userText));

                // Сохраняем исходное значение только после определения поля.
                // Оно нужно preserveUnparsedAnswer(), чтобы отличить реальное
                // изменение от нераспознанного ответа.
                expectedValueBefore = expectedField
                    ? state.project[expectedField]
                    : undefined;

                endDateCorrectionRequest = expectedField === 'dateEnd' && /(?:дата\s+и\s+время\s+)?окончан\w*.{0,35}(?:поменял\w*|изменил\w*|перенес\w*)|(?:поменял\w*|изменил\w*|перенес\w*).{0,35}(?:дат\w*|врем\w*).{0,25}окончан\w*/i.test(userText);
                const hasExplicitDateInCorrection = parseRussianDateMentions(userText).length > 0 || /\b(?:19|20)\d{2}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[./]\d{1,2}(?:[./](?:\d{2}|\d{4}))?\b/i.test(userText);
                dateStartCorrectionRequest = expectedField === 'dateStart' && !hasExplicitDateInCorrection && /(?:дата\s+начала|начало\s+мероприятия|дата\s+старта).{0,35}(?:друг\w*|поменял\w*|изменил\w*|перенес\w*)|(?:друг\w*|поменял\w*|изменил\w*|перенес\w*).{0,35}(?:дат\w*\s+начала|начал\w*\s+мероприятия)/i.test(userText);
                ambiguousEndDateRequest = expectedField === 'dateEnd' && parseRussianDateMentions(userText).length >= 2 && /\b(?:или|либо)\b/i.test(userText);
                liftDimensionsLaterRequest = expectedField === 'liftDimensions' && /(?:узнаю|уточню|потом\s+(?:напишу|сообщу)|позже\s+(?:напишу|сообщу)|пока\s+не\s+знаю)/i.test(userText);
                if (dateStartCorrectionRequest && !state.dateStartCorrectionOriginal && hasDateAndTime(state.project.dateStart)) {
                    state.dateStartCorrectionOriginal = String(state.project.dateStart);
                }
                if (endDateCorrectionRequest || dateStartCorrectionRequest || ambiguousEndDateRequest) suppressControlledQuestion = true;

                const extracted =
                    await extractClientData(
                        state,
                        userText,
                        {
                            expectedField,
                            editBlock: state.confirmation.editBlock
                        }
                    );

                const projectorAlternativeInContext = isProjectorRequestInLedContext(userText, state, expectedField);
                if (projectorAlternativeInContext) {
                    projectorAlternativeNotice = true;
                    // Упоминание проектора не должно ни добавлять несуществующую
                    // категорию, ни удалять уже выбранный LED, ни попадать в ledDetails.
                    extracted.equipment = undefined;
                    extracted.ledDetails = undefined;
                    extracted.ledContent = undefined;
                    extracted.ledSuspension = undefined;
                    deterministicAssistantText = 'К сожалению, в парке оборудования MLK нет проекторов, и мы не предоставляем такую услугу. Поэтому заменить LED-экран проектором не сможем. LED-экран оставляю в заявке; если вы захотите его убрать, просто скажите об этом.';
                    fixedAck = true;
                }


                // Защита от переноса информации между
                // монтажом и демонтажом.
                if (
                    expectedField === 'mount'
                ) {
                    extracted.demount = undefined;
                }


                if (
                    expectedField === 'demount'
                ) {
                    extracted.mount = undefined;
                }

                // Не позволяем экстрактору самовольно закрыть этапы монтажа/демонтажа
                // по постороннему ответу вроде «вы сами решите».
                // Сохраняем эти поля из дополнительной фразы только при явном указании
                // соответствующего условия или времени.
                const explicitMountCondition = /(?:монтаж|монтировать|монтировк|установк).{0,70}(?:ночью|ночн\w*|утром|с утра|рано утром|в любое время|любое время|по согласован\w*|после \d|до \d|с \d|\b\d{1,2}[:.]\d{2}\b)|(?:ночью|утром|с утра|рано утром|в любое время|по согласован\w*).{0,70}(?:монтаж|монтировать|установк)/i.test(userText);
                const explicitDemountCondition = /(?:демонтаж|демонтировать|сняти\w*).{0,70}(?:ночью|ночн\w*|рано утром|в любое время|любое время|по согласован\w*|после \d|до \d|с \d|\b\d{1,2}[:.]\d{2}\b)|(?:ночью|рано утром|в любое время|по согласован\w*).{0,70}(?:демонтаж|демонтировать|сняти\w*)/i.test(userText);

                // Модель иногда ставит «00:00» там, где клиент назвал только дату:
                // это не время, спросим его отдельно. Настоящая полночь: «до 00:00», «до полуночи».
                if (!/(?:(?<![\d:])0{1,2}[:.]00|24[:.]00|полноч)/i.test(userText)) {
                    for (const key of ['dateStart', 'dateEnd', 'readyDate']) {
                        if (typeof extracted[key] === 'string' && /\s00:00$/.test(extracted[key])) {
                            extracted[key] = extracted[key].replace(/\s00:00$/, '');
                        }
                    }
                }

                // Ответ «Минск» на вопрос о городе не должен заменять адрес площадки.
                if (expectedField === 'city') {
                    extracted.location = undefined;
                }

                // Контент и подвес LED заполняем только если клиент о них действительно говорит.
                if (expectedField !== 'ledContent' && !/(?:ролик|заставк|видео|логотип|трансляц|презентац|контент|картинк|фото|слайд|камер|реклам)/i.test(userText)) {
                    extracted.ledContent = undefined;
                }
                if (expectedField !== 'ledSuspension' && !/(?:подвес|подвеш|напол|ферм|стойк|треног|крепл)/i.test(userText)) {
                    extracted.ledSuspension = undefined;
                }

                if (expectedField !== 'mount' && !explicitMountCondition) {
                    extracted.mount = undefined;
                    extracted.mountTime = undefined;
                }
                if (expectedField !== 'demount' && !explicitDemountCondition) {
                    extracted.demount = undefined;
                    extracted.demountTime = undefined;
                }

                // Когда ожидаем размеры лифта, ответ с размерами
                // не должен случайно менять уже установленный тип лифта.
                if (expectedField === 'liftDimensions') {
                    extracted.lift = undefined;
                    if (/\d+\s*(?:м|метр(?:а|ов)?)?\s*(?:×|х|x|на)\s*\d+/i.test(userText)) {
                        extracted.liftDimensions = userText.trim();
                    }
                }

                // Не позволяем модели заполнять тип лифта по ответу на другой вопрос
                // (например, «5 или 6» на вопрос об этаже). Нужен ответ о лифте
                // либо явное упоминание лифта в сообщении клиента.
                if (expectedField !== 'lift' && !/лифт/i.test(userText)) {
                    extracted.lift = undefined;
                }

                // Уточняем ответ про лифт по прямому смыслу сообщения.
                // Пассажирский лифт не приравниваем к грузовому.
                if (expectedField === 'lift') {
                    const lower = userText.toLowerCase();
                    if (/(пассажирск|обычн.{0,20}лифт|обычн.{0,20}(не очень больш|небольш|маленьк)|не очень больш.{0,20}лиф|только.{0,20}пассажир)/i.test(lower)) {
                        extracted.lift = 'passenger_lift';
                    } else if (/(грузов.{0,20}(есть|имеется)|есть.{0,20}грузов)/i.test(lower)) {
                        extracted.lift = 'has_lift';
                    } else if (/(по лестниц|носить.{0,20}лестниц|без лифт)/i.test(lower)) {
                        extracted.lift = 'stairs';
                    } else if (/(не знаю|не уверен|не уверена)/i.test(lower)) {
                        extracted.lift = 'unknown';
                    }
                }

                // Если клиент подтвердил, что звуковой райдер есть,
                // но вместо файла описывает требования текстом, сохраняем
                // содержательный ответ напрямую. Короткие ответы вроде
                // «текстом» не считаем самим содержанием райдера.
                if (
                    state.pendingSoundRider ||
                    state.lastAction === 'ask_sound_rider_yes'
                ) {
                    const riderReply = userText.trim();
                    const isRiderMetaReply =
                        /^(текстом|файлом|в сообщении|позже|сейчас|пришлю|отправлю|да|есть)$/i.test(riderReply) ||
                        /(ты на связи|вы на связи|алло|ау|привет)/i.test(riderReply);
                    const explicitlyAboutRider =
                        /(?:по\s+райдеру|райдер[а-яё]*|в\s+райдере)/i.test(riderReply);
                    const riderIsCurrentExpectedField = expectedField === 'soundRider';

                    if (isRiderMetaReply) {
                        // Это ответ о способе отправки или проверка связи,
                        // а не сами требования райдера.
                        extracted.soundRider = undefined;
                    } else if ((riderIsCurrentExpectedField || explicitlyAboutRider) && riderReply.length >= 5) {
                        // Не перехватываем ответ на следующий вопрос квалификации.
                        // Позднее текстовое описание принимаем, если клиент явно
                        // обозначил, что оно относится к звуковому райдеру.
                        extracted.soundRider = riderReply;
                        state.pendingSoundRider = false;
                        if (state.lastAction === 'ask_sound_rider_yes') state.lastAction = 'ask_sound_rider_received';
                    }
                }

                // Понимаем распространённый профессиональный жаргон по смыслу,
                // даже если extraction не вернул структурированное поле.
                // «Фанера/под фанеру» в контексте артистов означает фонограммы.
                if (
                    expectedField === 'soundDetails' &&
                    /фанер|фонограмм|под\s+фанер/i.test(userText)
                ) {
                    extracted.soundDetails = /в основном|преимущественно|большинств|почти все/i.test(userText)
                        ? 'В основном используются фонограммы'
                        : 'Используются фонограммы';
                }

                // Для световых приборов «нет отдельных требований» не означает
                // «свет не нужен». Не допускаем семантического превращения в not_required.
                if (expectedField === 'lightFixtures' &&
                    /(?:отдельн\w*|особ\w*|конкретн\w*).{0,45}(?:требован\w*|указан\w*).{0,35}(?:нет|не\s+нужн\w*)|(?:нет|не\s+нужн\w*).{0,45}(?:отдельн\w*|особ\w*|конкретн\w*).{0,35}(?:требован\w*|указан\w*)/i.test(userText)) {
                    extracted.lightFixtures = 'Отдельных требований к типу и количеству световых приборов нет';
                }

                // Короткие и разговорные отрицательные ответы на вопрос о бэклайне
                // — полноценный ответ. Принимаем также частые опечатки.
                if (
                    expectedField === 'backline' &&
                    /^\s*(?:нет|не\s+(?:надо|нужн\w*|треб\w*|труб\w*|понадоб\w*)|не\s+треб\w*)\s*[.!?]*\s*$/i.test(userText)
                ) {
                    extracted.backline = 'not_required';
                }

                // Вопрос о конкретной гарнитуре относится к звуковой программе,
                // а не к бэклайну. Не закрываем им вопрос о мониторах/инструментах.
                if (expectedField === 'backline' && /(?:гарнитур|микрофон|mu\s*[- ]?\s*\d|mipro|радиосистем|ведущ\w*).{0,80}(?:подойд|нужн|можно|будет|телесн\w*|бежев\w*)|(?:подойд|нужн|можно|будет).{0,80}(?:гарнитур|микрофон|mu\s*[- ]?\s*\d|mipro)/i.test(userText)) {
                    extracted.backline = undefined;
                    extracted.soundDetails = undefined;
                }

                if (endDateCorrectionRequest || dateStartCorrectionRequest) {
                    extracted.dateStart = undefined;
                    extracted.dateEnd = undefined;
                    extracted.readyDate = undefined;
                }

                const previousLedDetails = state.project.ledDetails;

                // «Контент, причём ваш» в диалоге с Дмитрием означает контент со стороны MLK,
                // а не контент клиента. Не оставляем неоднозначное местоимение в заявке.
                if (expectedField === 'ledContent' && /контент|материал|ролик|видео/i.test(userText) &&
                    /(?:ваш|ваша|ваше|ваши|с\s+вашей\s+стороны|а\s+не\s+наш|не\s+наш)/i.test(userText)) {
                    extracted.ledContent = 'Контент предоставляет команда MLK';
                }

                if (TIME_FIELDS.includes(expectedField)) {
                    extracted.dateStart = undefined;
                    extracted.dateEnd = undefined;
                    extracted.readyDate = undefined;
                }

                const explicitReadyTime = /(?:оборудован\w*|все\s+должно\s+стоять|всё\s+должно\s+стоять|конструкц\w*).{0,100}(?:готов\w*|стоять|установлен\w*|к\s*\d{1,2})/i.test(userText) &&
                    Boolean(parseTimeAnswer(userText));
                if (explicitReadyTime) {
                    extracted.dateStart = undefined;
                    extracted.dateEnd = undefined;
                    extracted.readyDate = undefined;
                }

                const dateMentionsForAmbiguity = parseRussianDateMentions(userText);
                ambiguousEndDateRequest = expectedField === 'dateEnd' && dateMentionsForAmbiguity.length >= 2 && /\b(?:или|либо)\b/i.test(userText);
                if (ambiguousEndDateRequest) {
                    extracted.dateEnd = undefined;
                    extracted.dateStart = undefined;
                    state.project.dateEnd = null;
                    deferField(state, 'dateEnd', `Клиент назвал несколько вариантов даты окончания: ${userText}`);
                    state.confirmationStatus = state.confirmationStatus || {};
                    state.confirmationStatus.dateEnd = 'tentative';
                }

                mergeProjectData(
                    state,
                    extracted,
                    userText,
                    { isQuestionIntent }
                );

                if (expectedField === 'guestCount') {
                    const guestRange = userText.match(/(?:около\s*)?(\d{1,5})\s*(?:-|–|—|до|по|или)\s*(\d{1,5})\s*(?:человек\w*|гост\w*|участник\w*)?/i)
                        || userText.match(/(?:около\s*)?(\d{1,5})\s+(\d{1,5})\s*(?:человек\w*|гост\w*|участник\w*)/i)
                        || userText.match(/^(?:около\s*)?(\d{1,5})\s+(\d{1,5})(?:\s+(?:примерно|около|ориентировочно))?[.!]?$/i);
                    if (guestRange) {
                        state.project.guestCount = `${guestRange[1]}–${guestRange[2]}`;
                        state.confirmationStatus = state.confirmationStatus || {};
                        state.confirmationStatus.guestCount = /(?:или|примерно|около|ориентировочно)/i.test(userText) ? 'tentative' : 'confirmed';
                    }
                }

                if (expectedField === 'eventType') {
                    const directEventType = inferEventTypeFromText(userText);
                    if (directEventType) {
                        state.project.eventType = directEventType.category;
                        state.project.eventTypeOriginal = directEventType.original;
                        state.confirmationStatus = state.confirmationStatus || {};
                        state.confirmationStatus.eventType = 'confirmed';
                        if (state.deferredFields) delete state.deferredFields.eventType;
                    }
                }

                // Формат «Выставки (Стенд фирмы)» может прийти внутри длинного
                // сообщения с описанием проекта. Сохраняем уточнение из скобок
                // независимо от того, какое поле было ожидаемым.
                const explicitExhibitionFormat = userText.match(/выставк[а-яё]*\s*\(([^)]{1,100})\)/i);
                if (explicitExhibitionFormat) {
                    state.project.eventType = 'exhibitions';
                    state.project.eventTypeOriginal = explicitExhibitionFormat[1].trim();
                    state.confirmationStatus = state.confirmationStatus || {};
                    state.confirmationStatus.eventType = 'confirmed';
                    if (state.deferredFields) delete state.deferredFields.eventType;
                }

                if (expectedField === 'ledDetails' && explicitlyUnknownDimensions(userText)) {
                    deferField(state, 'ledDetails', `Размеры LED-экрана пока неизвестны; ответ клиента: ${userText}`);
                }

                // «К следующему вопросу», «я же уже сказал»: не зацикливаемся на LED.
                if (expectedField === 'ledDetails' && SKIP_QUESTION_RE.test(userText.trim()) && state.project.ledDetails) {
                    deferField(state, 'ledDetails', 'Размеры LED-экрана пока неизвестны: клиент предложил перейти к следующему вопросу, детали уточнит менеджер');
                    skipPreserve = true;
                }

                // Извлекаем даты, условия монтажа/демонтажа и поздние уточнения лифта
                // непосредственно из формулировки клиента, не полагаясь только на JSON DeepSeek.

                // Любое содержательное уточнение по LED дополняет исходное описание,
                // а не стирает его. Размеры полезны, но не обязательны, если
                // экран описан через сцену/расположение или решение оставлено MLK.
                if (expectedField === 'ledDetails' && previousLedDetails && !isProjectorRequestInLedContext(userText, state, expectedField)) {
                    const ledReply = userText.trim();
                    const acknowledgementOnly = /^(?:супер|отлично|хорошо|ок|окей|понятно|спасибо|да|ага|класс|замечательно)[.!\s🙏👍🙂😊]*$/i.test(ledReply) || SKIP_QUESTION_RE.test(ledReply) || /(?:написано|писал[а-я]*|говорил[а-я]*|сказал[а-я]*)\s+(?:же|уже)|я\s+же|уже\s+(?:писал|говорил|сказал)/i.test(ledReply);
                    const ledDimensions = ledReply.match(/(\d+(?:[,.]\d+)?)\s*(?:м|метр(?:а|ов)?)?\s*(?:×|х|x|на)\s*(\d+(?:[,.]\d+)?)\s*(?:м|метр(?:а|ов)?)?/i);
                    const isLedCorrection = /не\s+(?:его\s+)?располож\w*.{0,30}(?:а|,)?\s*(?:именно\s*)?(?:его\s*)?размер\w*|не\s+располож\w*.{0,30}размер\w*|нужен\s+один\s+такого\s+размер/i.test(ledReply);
                    // Короткий ответ только с новыми габаритами (например, «3 на 3»)
                    // является исправлением размера, а не дополнительным экраном/расположением.
                    const dimensionsOnlyReply = Boolean(ledDimensions) && /^(?:экран\s*)?\d+(?:[,.]\d+)?\s*(?:м\s*)?(?:×|х|x|на)\s*\d+(?:[,.]\d+)?\s*(?:м)?[.!]?$/i.test(ledReply);
                    if (acknowledgementOnly) {
                        // Реакция на предыдущий ответ не является техническим уточнением.
                    } else if ((isLedCorrection || dimensionsOnlyReply) && ledDimensions) {
                        const width = ledDimensions[1].replace(',', '.');
                        const height = ledDimensions[2].replace(',', '.');
                        state.project.ledDetails = `1 LED-экран размером ${width}×${height} м`;
                        state.confirmationStatus = state.confirmationStatus || {};
                        state.confirmationStatus.ledDetails = 'confirmed';
                        if (state.deferredFields) delete state.deferredFields.ledDetails;
                    } else if (
                        ledReply &&
                        ledReply.toLowerCase() !== String(previousLedDetails).trim().toLowerCase() &&
                        !String(previousLedDetails).toLowerCase().includes(ledReply.toLowerCase())
                    ) {
                        // Добавляем только новое: без повтора количества и без служебной приписки.
                        let clause = ledReply
                            .replace(/^\s*(?:\d+|один|одна|два|две|три)\s+экран[а-я]*\s*[.,;:—-]?\s*/i, '')
                            .trim() || ledReply;
                        clause = clause
                            .replace(/^расположен[а-я]*\s*/i, 'расположение: ')
                            .replace(/[.!]+$/, '');
                        clause = clause.charAt(0).toLowerCase() + clause.slice(1);
                        state.project.ledDetails = `${previousLedDetails}; ${clause}`;

                        // После трёх безуспешных уточнений не мучаем клиента: передаём менеджеру.
                        state.unparsedAttempts = state.unparsedAttempts || {};
                        state.unparsedAttempts.ledDetails = (state.unparsedAttempts.ledDetails || 0) + 1;
                        if (
                            state.unparsedAttempts.ledDetails >= 2 &&
                            (!hasLedQuantity(state.project.ledDetails) || !hasExplicitDimensions(state.project.ledDetails))
                        ) {
                            deferField(state, 'ledDetails', 'Размеры LED-экрана пока неизвестны: количество и размеры нужно уточнить у клиента');
                            skipPreserve = true;
                        }
                    }
                }

                // Надёжный резервный разбор размеров LED: короткий ответ «3 на 3»
                // заменяет размеры, даже если модель перед этим вернула пустое поле.
                if (expectedField === 'ledDetails') {
                    const directLedDimensions = userText.trim().match(/^(?:экран\s*)?(\d+(?:[,.]\d+)?)\s*(?:м\s*)?(?:×|х|x|на)\s*(\d+(?:[,.]\d+)?)\s*(?:м)?[.!]?$/i);
                    if (directLedDimensions) {
                        const width = directLedDimensions[1].replace(',', '.');
                        const height = directLedDimensions[2].replace(',', '.');
                        state.project.ledDetails = `1 LED-экран размером ${width}×${height} м`;
                        state.confirmationStatus = state.confirmationStatus || {};
                        state.confirmationStatus.ledDetails = 'confirmed';
                        if (state.deferredFields) delete state.deferredFields.ledDetails;
                    }
                }

                // Если сейчас ожидался этаж, короткий ответ «3» или «3-й этаж»
                // фиксируем напрямую. Это поле нельзя оставлять на усмотрение LLM.
                if (expectedField === 'floor') {
                    // Не сводим «3 или 4, точно не помню» к одному числу.
                    const floorRange = userText.trim().match(/(?:этаж\s*)?(\d{1,2})\s*(?:или|[-–])\s*(\d{1,2})(?:\s*этаж)?/i);
                    if (floorRange) {
                        // «2 или 3» — это ответ про этаж, а не размер экрана.
                        // Сохраняем оба варианта и продолжаем квалификацию: для любого
                        // этажа выше первого нужно выяснить, есть ли грузовой лифт.
                        state.project.floor = `${floorRange[1]}–${floorRange[2]} (предварительно)`;
                        state.confirmationStatus = state.confirmationStatus || {};
                        state.confirmationStatus.floor = 'tentative';
                        extracted.floor = undefined;
                        if (state.deferredFields) delete state.deferredFields.floor;
                    }
                    // Принимаем короткие варианты: «7», «7-й», «7-й этаж», «этаж 7».
                    const floorMatch = userText.trim().match(/^(?:этаж\s*)?(\d{1,2})(?:\s*[-–]?\s*(?:й|ый|ой)?(?:\s*этаж)?)?[.!]?$/i);
                    const wordFloors = {
                        'первый': 1, 'первый этаж': 1,
                        'второй': 2, 'второй этаж': 2,
                        'третий': 3, 'третий этаж': 3,
                        'четвертый': 4, 'четвёртый': 4,
                        'четвертый этаж': 4, 'четвёртый этаж': 4,
                        'пятый': 5, 'пятый этаж': 5,
                        'шестой': 6, 'шестой этаж': 6,
                        'седьмой': 7, 'седьмой этаж': 7,
                        'восьмой': 8, 'восьмой этаж': 8,
                        'девятый': 9, 'девятый этаж': 9,
                        'десятый': 10, 'десятый этаж': 10
                    };
                    const normalizedFloorText = userText.trim().toLowerCase().replace(/ё/g, 'е');
                    if (floorRange && /не\s*(?:помню|знаю|уверен)|точно\s+не|примерно|возможно/i.test(userText)) {
                        // Диапазон уже сохранён выше.
                    } else if (floorMatch) {
                        state.project.floor = Number(floorMatch[1]);
                        if (state.deferredFields) delete state.deferredFields.floor;
                    } else if (wordFloors[normalizedFloorText] !== undefined) {
                        state.project.floor = wordFloors[normalizedFloorText];
                        if (state.deferredFields) delete state.deferredFields.floor;
                    }
                }

                // Если модель не распознала очевидные размеры,
                // сохраняем ответ клиента без потери исходной формулировки.
                if (
                    expectedField === 'liftDimensions' &&
                    /\d+\s*(?:м|метр(?:а|ов)?)?\s*(?:×|х|x|на)\s*\d+/i.test(userText)
                ) {
                    state.project.liftDimensions = userText.trim();
                    if (state.deferredFields) delete state.deferredFields.liftDimensions;
                }

                // Если клиент поручает решение MLK, это полноценный ответ,
                // а не повод задавать вопрос о подвесе повторно.
                if (
                    expectedField === 'ledSuspension' &&
                    /(?:вы\s*(?:сами\s*)?решите|решите\s*сами|значит.{0,25}вы\s*и\s*решите|на\s*ваше\s*усмотрение|вам\s*виднее|ваша\s*(?:же\s*)?сцена|ваш(?:а|е)?\s*(?:же\s*)?(?:экран|конструкция|решение)|на\s*вашей\s*стороне|определите\s*сами|оставим\s*на\s*вас)/i.test(userText)
                ) {
                    state.project.ledSuspension = 'Способ установки определить специалистам MLK';
                    if (state.deferredFields) delete state.deferredFields.ledSuspension;
                }

                // Если клиент ответил на общий вопрос о датах, не задаём тот же вопрос
                // повторно: нераспознанные части помечаем как требующие ручного уточнения.
                if (TIME_FIELDS.includes(expectedField)) {
                    // Вопрос касается только времени: не позволяем модели перезаписать другие даты.
                    extracted.dateStart = undefined;
                    extracted.dateEnd = undefined;
                    extracted.readyDate = undefined;
                }
                if (expectedField === 'dateConflict') {
                    const startDate = parseIsoDateTime(state.project.dateStart);
                    const endDate = parseIsoDateTime(state.project.dateEnd);
                    if (startDate && endDate && endDate < startDate) {
                        deferField(state, 'dateConflict', userText);
                    } else if (state.deferredFields) {
                        delete state.deferredFields.dateConflict;
                    }
                } else if (!suppressControlledQuestion && !endDateCorrectionRequest && !isQuestionIntent && !skipPreserve &&
                    !(expectedField === 'ledDetails' && isProjectorRequestInLedContext(userText, state, expectedField))) {
                    preserveUnparsedAnswer(state, expectedField, userText, expectedValueBefore);
                }

            } catch (error) {

                console.warn(
                    '⚠️ Sales Engine extraction error:',
                    error.message
                );

                extractionFailed = true;

                // Даже при ошибке DeepSeek не возвращаем клиенту тот же вопрос.
                if (!suppressControlledQuestion && !isQuestionIntent && !skipPreserve &&
                    !(expectedField === 'ledDetails' && isProjectorRequestInLedContext(userText, state, expectedField))) {
                    preserveUnparsedAnswer(state, expectedField, userText, expectedValueBefore);
                }
            }

            // Прямой разбор дат запускаем независимо от успеха DeepSeek extraction.
            // Это сохраняет даты из текста даже при временной ошибке AI.
            applyDirectContextualAnswers(state, userText, expectedField);
            applyExplicitReadinessDateTime(state, userText);

            // При уточнении только времени монтажа сохраняем ранее зафиксированную
            // календарную дату. Extraction не должен превращать 19 января в 20 января
            // только потому, что клиент написал «время монтажа в 10:00».
            if (expectedField === 'mountTime' && !parseRussianDateMentions(userText).length) {
                const previousMountDate = String(datesBefore.mountTime || '').match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
                const directMountTime = parseTimeAnswer(userText);
                if (previousMountDate && directMountTime) {
                    state.project.mountTime = `${previousMountDate} ${directMountTime}`;
                    state.confirmationStatus = state.confirmationStatus || {};
                    state.confirmationStatus.mountTime = 'confirmed';
                    if (state.deferredFields) delete state.deferredFields.mountTime;
                }
            }

            // Дополнительная проверка после прямого разбора текста: дата мероприятия
            // могла измениться не через extraction, а через applyExplicitEventDates.
            const eventDateAfterDirectParse = String(state.project.dateStart || '').slice(0, 10);
            const readyDateBeforeMessage = String(datesBefore.readyDate || '').slice(0, 10);
            if (datesBefore.dateStart && eventDateAfterDirectParse &&
                String(datesBefore.dateStart).slice(0, 10) !== eventDateAfterDirectParse &&
                readyDateBeforeMessage && readyDateBeforeMessage === String(datesBefore.dateStart).slice(0, 10)) {
                state.deferredFields = state.deferredFields || {};
                state.deferredFields.readyDate = `После переноса мероприятия с ${String(datesBefore.dateStart).slice(0, 10)} на ${eventDateAfterDirectParse} нужно подтвердить готовность: оставить ${readyDateBeforeMessage} или перенести на ${eventDateAfterDirectParse}`;
                state.confirmationStatus = state.confirmationStatus || {};
                state.confirmationStatus.readyDate = 'tentative';
            }

            // При исправлении даты начала без нового времени сохраняем время,
            // которое было подтверждено до временного/ошибочного исправления.
            // Например: было 5 декабря 11:00, клиент временно назвал 10 декабря,
            // затем поправил только дату на 5 декабря — возвращаем 11:00, а не 10:00.
            if (state.dateStartCorrectionOriginal && expectedField === 'dateStart') {
                const correctionDateMentions = parseRussianDateMentions(userText);
                const explicitCorrectionDate = correctionDateMentions[0]?.date?.slice(0, 10);
                const explicitCorrectionTime = /(?:\b(?:в|к|около|примерно)\s*\d{1,2}(?::[0-5]\d|\s*(?:утра|дня|вечера|ночи)?\b)|\b\d{1,2}:[0-5]\d\b)/i.test(userText);
                if (explicitCorrectionDate && !explicitCorrectionTime) {
                    const originalTime = String(state.dateStartCorrectionOriginal).match(/^\d{4}-\d{2}-\d{2}\s+(\d{1,2}:\d{2})$/)?.[1];
                    state.project.dateStart = `${explicitCorrectionDate}${originalTime ? ` ${originalTime}` : ''}`;
                    state.confirmationStatus = state.confirmationStatus || {};
                    state.confirmationStatus.dateStart = originalTime ? 'confirmed' : 'tentative';
                    if (state.deferredFields) delete state.deferredFields.dateStart;
                    delete state.dateStartCorrectionOriginal;
                }
            }

            if (TIME_FIELDS.includes(expectedField)) {
                const appliedTime = applyDirectTimeAnswer(state, expectedField, userText);
                if (!appliedTime && !suppressControlledQuestion) {
                    // Не откладываем дату целиком: просим только корректное время повторно.
                    state.confirmationStatus = state.confirmationStatus || {};
                    state.confirmationStatus[expectedField] = 'unknown';
                }
            }

            // Вопрос касался только времени: остальные даты остаются как были.
            if (expectedField && TIME_FIELDS.includes(expectedField)) {
                const keep = {
                    dateStartTime: ['dateEnd', 'readyDate'],
                    dateEndTime: ['dateStart', 'readyDate'],
                    readyDateTime: ['dateStart', 'dateEnd'],
                    eventTimes: ['readyDate']
                }[expectedField] || [];
                for (const field of keep) {
                    if (datesBefore[field] !== undefined && state.project[field] !== datesBefore[field]) {
                        state.project[field] = datesBefore[field];
                    }
                }
            }

            // Размеры конструкции (арка, подиум): дописываем к описанию, спрашиваем один раз.
            if (expectedField === 'stageDims' && !isQuestionIntent && !state.project.stageDimsAsked) {
                state.project.stageDimsAsked = true;
                const reply = userText.trim().replace(/[.!]+$/, '');
                if (reply && !hasExplicitDimensions(state.project.stageDetails)) {
                    const unknown = explicitlyUnknownDimensions(reply) || /^(?:не\s+знаю|пока\s+нет|потом|уточню|не\s+определ)/i.test(reply);
                    state.project.stageDetails = `${state.project.stageDetails}; ${unknown ? 'размеры пока неизвестны' : `размеры: ${reply}`}`;
                }
            }

            // Ответ на вопрос о городе: дописываем город к адресу.
            if (expectedField === 'city' && !isQuestionIntent && !state.project.city) {
                const answer = parseCityAnswer(userText);
                if (!answer) {
                    deferField(state, 'city', 'Город площадки нужно уточнить');
                } else {
                    state.project.city = canonicalCity(answer);
                    const normalize = value => String(value).toLowerCase().replace(/ё/g, 'е');
                    if (!normalize(state.project.location || '').includes(normalize(state.project.city))) {
                        state.project.location = `${state.project.location}, ${state.project.city}`;
                    }
                }
            }

            // Название мероприятия или компании («Стенд фирмы Комунарка»).
            if (!isQuestionIntent && userText.length <= 600) {
                const name = extractEventNameFromText(userText);
                if (name) state.client.company = name;
            }

            // Клиент назвал формат своими словами («Мюзикл»): запоминаем его слово вместе с категорией.
            if (
                expectedField === 'eventType' &&
                state.project.eventType &&
                !state.project.eventTypeOriginal &&
                !isQuestionIntent &&
                userText.trim().length <= 60 &&
                !/\?/.test(userText)
            ) {
                const word = userText.trim().replace(/[.!]+$/, '');
                state.project.eventTypeOriginal = word.charAt(0).toUpperCase() + word.slice(1);
            }

            // Клиент выбрал блок «Исправить» и написал правку: возвращаемся к подтверждению.
            if (state.confirmation.editBlock && !isQuestionIntent) {

                if (
                    state.confirmation.editBlock === 'other' &&
                    /\+?\d[\d\s()\-]{8,}\d/.test(userText)
                ) {
                    state.client.contacts = userText.trim();
                }

                state.confirmation.editBlock = null;
                state.confirmation.status = 'awaiting';
            }
        }


        // После любого изменения состояния
        // пересчитываем зависимости.
        cleanDependentFields(
            state
        );
        refreshApplicationCode(state);


        // INTENT уже определён выше, до извлечения данных.


        // --------------------------------------------------------
        // PERMISSION TO ASK ANOTHER QUESTION
        // --------------------------------------------------------

        if (
            intent === 'question' &&
            /^(?:а\s*)?(?:можно|можно ли|разрешите)\s+(?:(?:ещё|еще)\s+)?(?:задать|спросить)\s+(?:(?:ещё|еще)\s+)?вопрос\??$|^(?:а\s*)?(?:можно|можно ли)\s+(?:(?:ещё|еще)\s+)?вопрос(?:\s+(?:задать|спросить))?\??$/i.test(userText.trim())
        ) {
            const text = 'Конечно! Задавайте, я постараюсь помочь.';
            addHistory(state, 'assistant', text);
            const result = prepareResult(state, text, intent);
            if (initialGreeting) result.text = `${initialGreeting}\n\n${result.text}`;
            return result;
        }


        // --------------------------------------------------------
        // MANAGER REQUEST
        // --------------------------------------------------------

        if (
            intent === 'manager_request' &&
            !optionalHandled
        ) {

            const text =
                'Понял. Менеджер видит наш диалог и сможет подключиться к нему.';


            addHistory(state, 'assistant', text);
            state.updatedAt = new Date().toISOString();
            await persistSalesState(state);

            const result = prepareResult(state, text, intent);

            // Передача менеджеру — завершённый ответ.
            // Не показываем кнопки квалификации из текущего незавершённого шага.
            result.actions = [];


            if (
                initialGreeting
            ) {

                result.text =
                    `${initialGreeting}\n\n${result.text}`;
            }


            return result;
        }


        // --------------------------------------------------------
        // OUT OF SCOPE
        // --------------------------------------------------------

        if (
            intent === 'out_of_scope'
        ) {

            const text =
                'Я занимаюсь техническим оснащением мероприятий MLK. Давайте лучше вернёмся к вашей заявке.';

            addHistory(
                state,
                'assistant',
                text
            );

            const result =
                prepareResult(
                    state,
                    text,
                    intent
                );

            if (
                initialGreeting
            ) {

                result.text =
                    `${initialGreeting}\n\n${result.text}`;
            }

            return result;
        }


        // --------------------------------------------------------
        // GENERATE RESPONSE
        // --------------------------------------------------------

        let assistantText = '';

        if (endDateCorrectionRequest) {
            assistantText = 'Конечно. На какую дату и время теперь нужно перенести окончание мероприятия? Напишите новую дату и время, пожалуйста.';
        } else if (dateStartCorrectionRequest) {
            assistantText = 'Конечно. На какую дату нужно перенести начало мероприятия? Напишите новую дату и время, пожалуйста.';
        } else if (liftDimensionsLaterRequest) {
            assistantText = 'Хорошо, размеры грузового лифта уточним позже.';
        } else if (ambiguousEndDateRequest) {
            assistantText = 'Вы назвали несколько возможных дат окончания. Какую дату считать окончательной? Пока не буду фиксировать один из вариантов без подтверждения.';
        }

        const normalizedUserQuestion = String(userText || '').trim().toLowerCase().replace(/[?!.,]+$/g, '');
        const repeatedPortfolioQuestion = intent === 'portfolio_question' && (state.history || []).slice(0, -1).some(item =>
            item.role === 'user' &&
            String(item.content || item.text || '').trim().toLowerCase().replace(/[?!.,]+$/g, '') === normalizedUserQuestion &&
            normalizedUserQuestion.length > 8
        );

        try {
            if (deterministicAssistantText) {
                assistantText = deterministicAssistantText;
            } else if (silentAck) {
                assistantText = '';
            } else if (endDateCorrectionRequest || dateStartCorrectionRequest || liftDimensionsLaterRequest || ambiguousEndDateRequest) {
                // Ответ задан детерминированно: нужно уточнение/подтверждение, а не догадка модели.
            } else if (repeatedPortfolioQuestion) {
                assistantText = 'Я уже отвечал на этот вопрос и не хочу повторяться или додумывать детали. Если нужны конкретные примеры проектов, площадок или мероприятий, могу передать этот вопрос менеджеру MLK.';
            } else {
                assistantText = await generateAssistantText(state, userText);
            }

        } catch (error) {

            console.warn(
                '⚠️ Sales Engine response error:',
                error.message
            );

            // Если и извлечение данных упало, нельзя говорить, что всё записано.
            assistantText = extractionFailed
                ? 'Извините, произошёл технический сбой, и часть информации могла не сохраниться. Давайте продолжим, а если что-то пропущу, вы сможете поправить.'
                : 'Спасибо. Информация зафиксирована.';
        }


        // --------------------------------------------------------
        // CONTROLLED NEXT QUESTION
        // --------------------------------------------------------

        // JS сам определяет следующий вопрос.
        // DeepSeek больше не имеет права выбирать его.

        // Явная синхронизация после применения ответа/действия клиента.
        // Вспомогательные вызовы calculateMissing() ниже уже не меняют state.
        prepareProjectDates(state);

        const controlledQuestion =
            buildControlledQuestion(
                state
            );


        // Следующий вопрос выбирает только Sales Engine по структурному
        // состоянию. Если модель всё же закончила ответ своим вопросом,
        // убираем только это последнее предложение (остальной ответ не трогаем).
        const deterministicReply =
            endDateCorrectionRequest ||
            dateStartCorrectionRequest ||
            ambiguousEndDateRequest ||
            liftDimensionsLaterRequest;

        let finalAssistantText = endDateCorrectionRequest
            ? 'Конечно. На какую дату и время теперь нужно перенести окончание мероприятия? Напишите новую дату и время, пожалуйста.'
            : dateStartCorrectionRequest
                ? 'Конечно. На какую дату нужно перенести начало мероприятия? Напишите новую дату и время, пожалуйста.'
                : liftDimensionsLaterRequest
                    ? 'Хорошо, размеры грузового лифта уточним позже.'
                    : ambiguousEndDateRequest
                        ? 'Вы назвали несколько возможных дат окончания. Какую дату считать окончательной? Пока не буду фиксировать один из вариантов без подтверждения.'
                        : (fixedAck || silentAck)
                            ? String(assistantText || '').trim()
                            : cleanAcknowledgementText(varyAcknowledgement(
                                String(assistantText || '').trim(),
                                state
                            ));

        const requiredMissing = calculateMissing(state);
        const optionalStep = requiredMissing.length ? null : getPendingOptionalStep(state);
        const applicationComplete = !requiredMissing.length && !optionalStep;

        const questionToAppend = (suppressControlledQuestion || isQuestionIntent) ? '' : (controlledQuestion || '');
        const applicationChanged = applicationSnapshot(state) !== applicationBeforeMessage;

        if (questionToAppend && !deterministicReply) {
            finalAssistantText = removeEchoedQuestions(finalAssistantText, questionToAppend, isQuestionIntent);
        }

        // Клиент изменил уже подтверждённую заявку: нужно подтвердить заново.
        if (applicationChanged && state.confirmation.status === 'confirmed') {
            state.confirmation.status = 'awaiting';
        }

        // Если заявка собрана и клиент уточнил/исправил данные (или закрыл последний
        // необязательный вопрос), показываем полный итог с кнопками «Подтвердить / Исправить».
        const showSummary = !deterministicReply &&
            !projectorAlternativeNotice &&
            applicationComplete &&
            applicationChanged &&
            !['manager_request', 'out_of_scope'].includes(intent);

        if (showSummary) {
            finalAssistantText = buildClientSummary(state);
            state.confirmation.status = 'awaiting';
        }

        // Если Sales Engine всё ещё требует ответ, удаляем заявления модели
        // о завершении заявки/передаче на КП. Это предотвращает противоречие
        // «всё собрано» + повторный обязательный вопрос.
        const completionClaim = /(?:информация по заявке собрана|всё, что нужно для подготовки предложения, собрано|заявка собрана|информация передана на подготовку коммерческого предложения|передаю (?:её )?на подготовку коммерческого предложения|кп готовится в рабочие дни)/i;
        if (questionToAppend && completionClaim.test(finalAssistantText)) {
            const claimIndex = finalAssistantText.search(completionClaim);
            finalAssistantText = finalAssistantText
                .slice(0, claimIndex)
                .trim()
                .replace(/(?:да|хорошо|понял|принял)[,!.:—–\s-]*$/i, '')
                .trim();
        }

        if (questionToAppend && !showSummary) {
            // Клиент задал вопрос: отвечаем и мягко возвращаемся к заявке.
            const bridge = isQuestionIntent && finalAssistantText ? 'Вернёмся к заявке.' : '';
            finalAssistantText = [
                finalAssistantText,
                bridge,
                questionToAppend
            ]
                .filter(Boolean)
                .join('\n\n');

            // Запоминаем, какой необязательный вопрос задан: следующий ответ клиента
            // будет считаться ответом именно на него.
            state.optional.asked = optionalStep || null;
        }

        // Удаляем повторяющиеся длинные строки, сохраняя пустые строки и абзацы.
        finalAssistantText = dedupeLines(cleanAcknowledgementText(softenManagerPromises(finalAssistantText)));

        if (!finalAssistantText) {
            finalAssistantText = questionToAppend || 'Спасибо. Информация зафиксирована.';
        }

        // Стартовое приветствие уже будет добавлено ниже отдельным блоком.
        // DeepSeek может принять первое сообщение клиента за ответ на уже
        // отправленное приветствие и начать свой текст с повторного «Добрый день».
        // Убираем только начальную фразу-приветствие, не затрагивая содержание.
        if (initialGreeting) {
            finalAssistantText = removeLeadingGreetingWhenInitialGreetingExists(finalAssistantText);

            // На первом сообщении после тихого завершения заявки отдельное
            // подтверждение перед первым вопросом тоже неуместно.
            finalAssistantText = finalAssistantText.replace(
                /^\s*(?:Записал(?:а)?|Зафиксировал(?:а)?|Хорошо|Отлично|Понял(?:а)? вас|Понял(?:а)?)[.!,:—–-]*\s*(?:\n\s*\n|\n)/i,
                ''
            ).trim();
        }


        // --------------------------------------------------------
        // HISTORY
        // --------------------------------------------------------

        addHistory(
            state,
            'assistant',
            finalAssistantText
        );


        // --------------------------------------------------------
        // RESULT
        // --------------------------------------------------------

        const result =
            prepareResult(
                state,
                finalAssistantText,
                intent
            );


        // --------------------------------------------------------
        // INITIAL GREETING
        // --------------------------------------------------------

        if (
            initialGreeting
        ) {

            result.text =
                `${initialGreeting}\n\n${result.text}`;
        }


        return result;

    } finally {

        await persistSalesState(
            state
        );
    }
}


// ============================================================
// PER-CLIENT QUEUE
// ============================================================
// Клиент может прислать несколько сообщений подряд. Обрабатываем их
// строго по очереди, чтобы состояние и история не перемешивались.

const clientQueues = new Map();

function runInClientQueue(clientId, task) {

    const key = String(clientId || '');
    const previous = clientQueues.get(key) || Promise.resolve();
    const run = previous.catch(() => {}).then(task);
    const tail = run.catch(() => {});

    clientQueues.set(key, tail);

    tail.then(() => {
        if (clientQueues.get(key) === tail) clientQueues.delete(key);
    });

    return run;
}

function processSalesMessage(clientId, message) {
    return runInClientQueue(clientId, async () => {
        const result = await processSalesMessageInner(clientId, message);
        const state = salesStates.get(String(clientId || ''));
        if (state?.persistenceStatus === 'failed' && result && typeof result === 'object') {
            const warning = 'Внимание: не удалось сохранить изменения заявки в базе данных. Я продолжу диалог, но перед дальнейшей работой менеджеру потребуется проверить сохранность последних данных.';
            result.text = [String(result.text || '').trim(), warning].filter(Boolean).join('\n\n');
            result.persistenceStatus = 'failed';
        }
        return result;
    });
}

function processStartQueued(clientId, clientName = '', options = {}) {
    return runInClientQueue(clientId, async () => {
        const result = await processStart(clientId, clientName, options);
        const state = salesStates.get(String(clientId || ''));
        if (state?.persistenceStatus === 'failed' && result && typeof result === 'object') {
            result.text = [String(result.text || '').trim(), 'Внимание: не удалось сохранить состояние заявки в базе данных. Диалог можно продолжить, но менеджеру потребуется проверить сохранность данных.'].filter(Boolean).join('\n\n');
            result.persistenceStatus = 'failed';
        }
        return result;
    });
}

// Закрывает текущую заявку, не удаляя историю переписки из client_messages.
// Оперативная история Sales Engine очищается, чтобы следующий запрос
// начинался как новый сценарий, а постоянные контакты клиента сохранялись.
async function finishSalesApplicationInner(clientId) {
    const existing = await hydrateSalesState(clientId);
    ensureStateExtras(existing);

    const clientName = existing.client?.name || '';
    const clientContacts = existing.client?.contacts || '';
    const clientCompany = existing.client?.company || '';
    const closedApplicationCode = existing.applicationCode || '';

    // Сначала гарантируем сохранение текущей заявки и её истории.
    // При ошибке не сбрасываем состояние в RAM.
    const existingSaved = await persistSalesState(existing);
    if (!existingSaved) {
        throw new Error('Не удалось сохранить текущую заявку перед закрытием. Сброс отменён.');
    }

    // Готовим новую заявку отдельно, не подменяя текущую в RAM до успешной
    // записи в Turso. Иначе при сбое после resetSalesClient старая заявка
    // останется в БД, а память уже будет показывать пустую новую.
    const state = createSalesState(clientId, clientName);
    state.client.name = clientName;
    state.client.contacts = clientContacts;
    state.client.company = clientCompany;
    state.history = [];
    state.updatedAt = new Date().toISOString();

    const newStateSaved = await persistSalesState(state);
    if (!newStateSaved) {
        throw new Error('Не удалось сохранить состояние после закрытия. Текущая заявка оставлена без изменений.');
    }

    salesStates.set(String(clientId || ''), state);

    return {
        closedApplicationCode,
        clientName,
        hasContacts: Boolean(clientContacts)
    };
}

function finishSalesApplication(clientId) {
    return runInClientQueue(clientId, () => finishSalesApplicationInner(clientId));
}

function processBusinessMessage(clientId, message = {}) {
    return runInClientQueue(clientId, async () => {
        const clientName = String(message.clientName || '');
        const state = await hydrateSalesState(clientId, clientName);
        ensureStateExtras(state);

        const hasProgress = hasApplicationProgress(state);
        const isConfirmed = state.confirmation?.status === 'confirmed';

        // Незавершённую заявку продолжаем без повторного вопроса «продолжить или начать заново».
        // Обычные вопросы клиента и ответы на текущий шаг обрабатывает Sales Engine.
        // Явный запрос начать сначала обрабатывается внутри processSalesMessageInner:
        // там выставляется pendingRestart и запрашивается подтверждение.

        // Подтверждённая заявка остаётся активным контекстом диалога.
        // Не запускаем новую заявку автоматически: клиент может обсуждать КП,
        // задавать вопросы или уточнять уже собранные данные.
        // Новую заявку/перезапуск начинаем только по явному запросу клиента,
        // который обрабатывается внутри processSalesMessageInner.

        // Новый клиент или обычное продолжение диалога.
        const result = await processSalesMessageInner(clientId, message);
        const latestState = salesStates.get(String(clientId || ''));
        if (latestState?.persistenceStatus === 'failed' && result && typeof result === 'object') {
            result.text = [String(result.text || '').trim(), 'Внимание: не удалось сохранить изменения заявки в базе данных. Диалог можно продолжить, но менеджеру потребуется проверить сохранность данных.'].filter(Boolean).join('\n\n');
            result.persistenceStatus = 'failed';
        }
        return result;
    });
}

function recordExternalMessage(clientId, role, content, meta = {}) {
    return runInClientQueue(clientId, async () => {
        const state = await hydrateSalesState(clientId, meta.clientName || '');
        addHistory(state, role === 'user' ? 'user' : 'assistant', content, {
            source: meta.source || 'external',
            sender: meta.sender || (role === 'user' ? 'client' : 'manager')
        });
        if (role === 'user') state.lastClientMessageAt = new Date().toISOString();
        state.updatedAt = new Date().toISOString();
        await persistSalesState(state);
        return true;
    });
}


// ============================================================
// EXPORTS
// ============================================================

module.exports = {

    processSalesMessage,

    processBusinessMessage,

    processStart: processStartQueued,

    finishSalesApplication,

    recordExternalMessage,

    getSalesState,

    resetSalesClient,

    deleteSalesClient,

    addHistory,

    getHistory,

    calculateMissing,

    getNextAction,

    getActions,

    buildManagerSummary,

    buildClientSummary,

    EVENT_TYPES,

    LEVELS,

    PERSONNEL,

    PLACES,

    EQUIPMENT,

    MOUNT,

    DEMOUNT

};
