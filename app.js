// --- State & Storage ---
const defaultEmployees = [
    { id: '1', name: 'Mauricio', color: 'blue' },
    { id: '2', name: 'Alejandro', color: 'green' },
    { id: '3', name: 'Arbey', color: 'red' },
    { id: '4', name: 'Fabian', color: 'yellow' },
    { id: '5', name: 'Atawil', color: 'grey' }
];

// Canonical color mapping by employee name (source of truth)
const EMPLOYEE_COLOR_MAP = {
    'Mauricio':  'blue',
    'Alejandro': 'green',
    'Arbey':     'red',
    'Fabian':    'yellow',
    'Atawil':    'grey'
};

let employees = JSON.parse(localStorage.getItem('parking_employees')) || defaultEmployees;
let overrides = JSON.parse(localStorage.getItem('parking_overrides')) || {};
let taskSettings = JSON.parse(localStorage.getItem('parking_task_settings')) || {
    bathTime: '09:00 - 11:00',
    lunchTime: '12:00 - 14:00'
};
let taskOverrides = JSON.parse(localStorage.getItem('parking_task_overrides')) || {};
let attendance   = JSON.parse(localStorage.getItem('parking_attendance'))      || {};
// attendance format: { 'YYYY-MM-DD': { 'empId': { status:'present'|'absent'|'replaced', replacedBy:'empId'|null, notes:'' } } }

// Anchor Monday for the scheduling algorithm (Monday, June 1, 2026)
const ANCHOR_DATE = new Date(2026, 5, 1); // June is 5 in JS Date (0-indexed)

// --- Helper Functions ---
function saveEmployees() {
    localStorage.setItem('parking_employees', JSON.stringify(employees));
}

function saveOverrides() {
    localStorage.setItem('parking_overrides', JSON.stringify(overrides));
}

function saveTaskSettings() {
    localStorage.setItem('parking_task_settings', JSON.stringify(taskSettings));
}

function saveTaskOverrides() {
    localStorage.setItem('parking_task_overrides', JSON.stringify(taskOverrides));
}

function saveAttendance() {
    localStorage.setItem('parking_attendance', JSON.stringify(attendance));
}

function getAttendanceStatus(dateStr, empId) {
    return attendance[dateStr] && attendance[dateStr][empId]
        ? attendance[dateStr][empId]
        : { status: 'present', replacedBy: null, notes: '' };
}

// Get the Monday of the week for a given date
function getMonday(d) {
    const date = new Date(d);
    const day = date.getDay();
    const diff = date.getDate() - day + (day === 0 ? -6 : 1); // adjust when day is sunday
    return new Date(date.setDate(diff));
}

// Calculate the week index relative to June 1, 2026
function getWeekIndex(date) {
    const monday = getMonday(date);
    // Set hours to midnight to avoid DST issues
    monday.setHours(0, 0, 0, 0);
    const anchorMonday = getMonday(ANCHOR_DATE);
    anchorMonday.setHours(0, 0, 0, 0);
    
    const diffTime = monday.getTime() - anchorMonday.getTime();
    const diffWeeks = Math.round(diffTime / (7 * 24 * 60 * 60 * 1000));
    return diffWeeks;
}

// --- The Scheduling Engine (Rules Engine) ---
function getShiftForDateAndEmployee(dateStr, employee) {
    // Check manual override first
    if (overrides[dateStr] && overrides[dateStr][employee.id]) {
        return overrides[dateStr][employee.id];
    }

    const date = new Date(dateStr + 'T00:00:00');
    const dayOfWeek = date.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    const weekIndex = getWeekIndex(date);

    // Group employees by role pools (use alphabetical order of name/ID for stable indexing)
    const verdePool = employees.filter(e => e.color === 'green').sort((a, b) => a.id.localeCompare(b.id));
    const supportPool = employees.filter(e => e.color === 'red' || e.color === 'blue').sort((a, b) => a.id.localeCompare(b.id));
    const rotationPool = employees.filter(e => e.color === 'yellow' || e.color === 'grey' || e.color === 'orange').sort((a, b) => a.id.localeCompare(b.id));

    const color = employee.color;

    // --- A. GREEN (Nights) POOL ---
    if (color === 'green') {
        const empIdx = verdePool.findIndex(e => e.id === employee.id);
        
        // Weekdays: always works night shift
        if (dayOfWeek >= 1 && dayOfWeek <= 5) {
            return '18:00 - 06:00';
        }
        
        // Saturdays: Verde rest week occurs on even weeks.
        // We alternate who rests on even weeks.
        if (dayOfWeek === 6) {
            const isVerdeRestWeek = Math.abs(weekIndex) % 2 === 0;
            if (isVerdeRestWeek && verdePool.length > 0) {
                // Determine who rests this week
                const restIdx = Math.floor(Math.abs(weekIndex) / 2) % verdePool.length;
                if (empIdx === restIdx) {
                    return 'Descanso';
                }
            }
            return '18:00 - 06:00';
        }
        
        // Sundays: always works night shift
        if (dayOfWeek === 0) {
            return '18:00 - 06:00';
        }
    }

    // --- B. RED/BLUE (Support) POOL ---
    if (color === 'red' || color === 'blue') {
        const empIdx = supportPool.findIndex(e => e.id === employee.id);
        
        // Weekdays: always works standard day shift
        if (dayOfWeek >= 1 && dayOfWeek <= 5) {
            return '06:00 - 18:00';
        }
        
        // Saturdays & Sundays: Support is active on even weeks (every 15 days)
        // Each active period alternates who covers Saturday vs Sunday:
        //   Period 0: Person[0]=Sat 07-16, Person[1]=Sun 06-18
        //   Period 1: Person[1]=Sat 07-16, Person[0]=Sun 06-18
        //   Period 2: Person[0]=Sat 07-16, Person[1]=Sun 06-18 ... etc.
        const isSupportWeek = Math.abs(weekIndex) % 2 === 0;
        if (isSupportWeek && supportPool.length > 0) {
            // Which active support period is this? (0, 1, 2, 3...)
            const supportPeriodNum = Math.floor(Math.abs(weekIndex) / 2);
            // Alternate who takes Saturday and who takes Sunday each period
            const satWorkerIdx = supportPeriodNum % supportPool.length;
            const sunWorkerIdx = (supportPeriodNum + 1) % supportPool.length;

            if (dayOfWeek === 6 && empIdx === satWorkerIdx) {
                return '07:00 - 16:00';
            }
            if (dayOfWeek === 0 && empIdx === sunWorkerIdx) {
                return '06:00 - 18:00';
            }
        }
        return 'Descanso';
    }

    // --- C. YELLOW/GREY/ORANGE (Rotation) POOL ---
    if (color === 'yellow' || color === 'grey' || color === 'orange') {
        const empIdx = rotationPool.findIndex(e => e.id === employee.id);
        if (empIdx === -1) return 'Descanso';

        const R = rotationPool.length;
        // Determine weekly shift type: 0 = Shift A (06-22), 1 = Shift B (05-18), >=2 = Descanso
        const weeklyShiftType = (empIdx + Math.abs(weekIndex)) % R;

        // Weekdays (L-V)
        if (dayOfWeek >= 1 && dayOfWeek <= 5) {
            if (weeklyShiftType === 0) return '06:00 - 22:00';
            if (weeklyShiftType === 1) return '05:00 - 18:00';
            return 'Descanso';
        }

        // Saturdays
        if (dayOfWeek === 6) {
            if (weeklyShiftType === 0) {
                // If Verde rests: cover Verde night.
                const isVerdeRestWeek = Math.abs(weekIndex) % 2 === 0;
                let isVerdeResting = false;
                if (isVerdeRestWeek && verdePool.length > 0) {
                    isVerdeResting = true;
                }
                
                if (isVerdeResting) {
                    return '18:00 - 06:00'; // Covers Verde night
                }
                return '06:00 - 22:00';
            }
            if (weeklyShiftType === 1) {
                return '06:00 - 18:00';
            }
            return 'Descanso';
        }

        // Sundays
        if (dayOfWeek === 0) {
            // Only the one who was early shift during the week works Sunday
            if (weeklyShiftType === 1) {
                return '06:00 - 18:00';
            }
            return 'Descanso';
        }
    }

    return 'Descanso';
}

// --- UI Rendering ---

// Tabs Navigation
document.querySelectorAll('.nav-links li').forEach(item => {
    item.addEventListener('click', () => {
        document.querySelectorAll('.nav-links li').forEach(li => li.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));
        
        item.classList.add('active');
        const tabId = item.getAttribute('data-tab');
        document.getElementById(tabId).classList.add('active');
    });
});

let currentMonthDate = new Date(2026, 5, 1); // Default to June 2026

function init() {
    // --- Data Migration: Fix any outdated employee colors in localStorage ---
    let migrationNeeded = false;
    employees = employees.map(emp => {
        const correctColor = EMPLOYEE_COLOR_MAP[emp.name];
        if (correctColor && emp.color !== correctColor) {
            migrationNeeded = true;
            return { ...emp, color: correctColor };
        }
        return emp;
    });
    if (migrationNeeded) {
        saveEmployees();
    }

    // Populate task settings inputs
    document.getElementById('settings-bath-time').value = taskSettings.bathTime;
    document.getElementById('settings-lunch-time').value = taskSettings.lunchTime;

    renderCalendar();
    renderEmployeeList();
    setupEventListeners();
    setupAttendanceListeners();
    renderReport();
    
    // Select the first day of the month by default on load
    const year = currentMonthDate.getFullYear();
    const month = String(currentMonthDate.getMonth() + 1).padStart(2, '0');
    selectDay(`${year}-${month}-01`);
}

function renderCalendar() {
    const year = currentMonthDate.getFullYear();
    const month = currentMonthDate.getMonth();
    
    // Set UI Month label
    const monthNames = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
    document.getElementById('current-month-display').innerText = `${monthNames[month]} ${year}`;
    document.getElementById('month-input').value = `${year}-${String(month + 1).padStart(2, '0')}`;
    
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 0, 0);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    
    // Day of week for 1st of month: JS 0 = Sunday, 1 = Monday. We want 0 = Monday, ..., 6 = Sunday
    let startDayIdx = firstDay.getDay() - 1;
    if (startDayIdx === -1) startDayIdx = 6; // Sunday becomes index 6
    
    const gridContainer = document.getElementById('calendar-days');
    gridContainer.innerHTML = '';
    
    // Blank days before the 1st
    for (let i = 0; i < startDayIdx; i++) {
        const emptyDay = document.createElement('div');
        emptyDay.classList.add('calendar-day', 'empty');
        gridContainer.appendChild(emptyDay);
    }
    
    // Render Month Days
    for (let day = 1; day <= daysInMonth; day++) {
        const dayDate = new Date(year, month, day);
        const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        
        const dayEl = document.createElement('div');
        dayEl.classList.add('calendar-day');
        
        // Mark today
        const today = new Date();
        if (today.getFullYear() === year && today.getMonth() === month && today.getDate() === day) {
            dayEl.classList.add('today');
        }
        
        dayEl.innerHTML = `<span class="day-number">${day}</span>`;
        
        // Add preview list of shifts
        const previewList = document.createElement('div');
        previewList.classList.add('day-shifts-preview');
        
        employees.forEach(emp => {
            const shift = getShiftForDateAndEmployee(dateStr, emp);
            if (shift && shift !== 'Descanso') {
                const shiftDot = document.createElement('div');
                shiftDot.classList.add('shift-preview-dot', `bg-${emp.color}`);
                shiftDot.innerHTML = `<strong>${emp.name[0]}:</strong> ${shift}`;
                previewList.appendChild(shiftDot);
            }
        });
        
        // Add tasks and rest previews inside the calendar cell
        const tasks = getTasksForDate(dateStr);
        const restingEmps = employees.filter(emp => {
            const shift = getShiftForDateAndEmployee(dateStr, emp);
            return !shift || shift === 'Descanso';
        }).map(emp => emp.name.split(' ')[0]).join(', ');

        const tasksPreview = document.createElement('div');
        tasksPreview.classList.add('day-tasks-preview');

        let tasksHTML = '';
        if (tasks.lunchChef && !tasks.lunchChef.startsWith("Sin asignar")) {
            const shortChefName = tasks.lunchChef.split(' ')[0];
            tasksHTML += `<div class="task-preview-item text-lunch" title="Cocina: ${tasks.lunchChef}"><i class="fa-solid fa-utensils"></i> ${shortChefName}</div>`;
        }
        if (tasks.bathroomCleaners && tasks.bathroomCleaners.length > 0) {
            const shortCleaners = tasks.bathroomCleaners.map(c => c.name.split(' ')[0]).join(', ');
            tasksHTML += `<div class="task-preview-item text-bath" title="Baños: ${shortCleaners}"><i class="fa-solid fa-soap"></i> ${shortCleaners}</div>`;
        }
        if (restingEmps) {
            tasksHTML += `<div class="task-preview-item text-descanso" title="Descansan: ${restingEmps}"><i class="fa-solid fa-bed"></i> Desc.: ${restingEmps}</div>`;
        }

        tasksPreview.innerHTML = tasksHTML;
        previewList.appendChild(tasksPreview);
        
        dayEl.appendChild(previewList);
        dayEl.addEventListener('click', () => selectDay(dateStr));
        gridContainer.appendChild(dayEl);
    }
}

// --- Tasks Calculation Engine ---
function getTasksForDate(dateStr) {
    const defaultTasks = calculateDefaultTasksForDate(dateStr);
    
    if (taskOverrides[dateStr]) {
        const o = taskOverrides[dateStr];
        if (o.lunchChef !== undefined) defaultTasks.lunchChef = o.lunchChef;
        if (o.bathroomCleaners !== undefined) defaultTasks.bathroomCleaners = o.bathroomCleaners;
        if (o.generalCleaner !== undefined) defaultTasks.generalCleaner = o.generalCleaner;
    }
    
    return defaultTasks;
}

function calculateDefaultTasksForDate(dateStr) {
    const date = new Date(dateStr + 'T00:00:00');
    const dayOfWeek = date.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    const weekIndex = getWeekIndex(date);

    // Get currently working employees for this day
    const workingEmployees = employees.filter(emp => {
        const shift = getShiftForDateAndEmployee(dateStr, emp);
        return shift && shift !== 'Descanso';
    });

    const verdePool = employees.filter(e => e.color === 'green').sort((a, b) => a.id.localeCompare(b.id));
    const supportPool = employees.filter(e => e.color === 'red' || e.color === 'blue').sort((a, b) => a.id.localeCompare(b.id));
    const rotationPool = employees.filter(e => e.color === 'yellow' || e.color === 'grey' || e.color === 'orange').sort((a, b) => a.id.localeCompare(b.id));

    let lunchChef = "Sin asignar (No hay personal de día)";
    let bathroomCleaners = [];
    let generalCleaner = "Sin asignar";

    // 1. LUNCH PREPARATION (Cocina)
    // Rules verified against Excel "Cocina" sheet (Jun 2026):
    //
    // WEEKDAYS (L-V): One person cooks the ENTIRE week (week-based rotation).
    //   Cook pool = rotationPool(grey,yellow,orange) + verdePool(green)
    //   Sorted by COLOR PRIORITY: grey=0, green=1, yellow=2, orange=3
    //   → With current staff: [Atawil(grey,0), Alejandro(green,1), Fabian(yellow,2)]
    //   → Week 0=Atawil, Week 1=Alejandro, Week 2=Fabian, Week 3=Atawil, ...
    //
    // SATURDAYS:
    //   - Support weeks (WI even): Apoyo present cooks (blue > red)
    //   - Non-support weeks (WI odd): Rotation cooks, alternating by non-support sat index
    //     Non-support sat #0(WI=1)→rotPool[0]=Atawil, #1(WI=3)→rotPool[1]=Fabian, ...
    //
    // SUNDAYS:
    //   - The rotation worker in Shift B (weeklyShiftType=1) cooks.
    //     This is the same person who works Sunday (06:00-18:00).
    //   - Fallback: any rotation day worker, then apoyo.

    const dayWorkers = workingEmployees.filter(e => e.color !== 'green');

    // Color priority for stable weekday cook ordering (matches Excel cycle)
    const colorPriority = { 'grey': 0, 'green': 1, 'yellow': 2, 'orange': 3 };
    const weekdayCookPool = [...rotationPool, ...verdePool]
        .sort((a, b) => (colorPriority[a.color] ?? 9) - (colorPriority[b.color] ?? 9));

    if (dayOfWeek >= 1 && dayOfWeek <= 5) {
        // Same person cooks all weekdays of the same week
        if (weekdayCookPool.length > 0) {
            const cookIdx = Math.abs(weekIndex) % weekdayCookPool.length;
            const targetCook = weekdayCookPool[cookIdx];
            if (targetCook && workingEmployees.some(e => e.id === targetCook.id)) {
                lunchChef = targetCook.name;
            } else {
                // Assigned cook is absent — find next available from pool
                const available = weekdayCookPool.find(c => workingEmployees.some(e => e.id === c.id));
                if (available) lunchChef = available.name;
                else if (dayWorkers.length > 0) lunchChef = dayWorkers[0].name;
            }
        }
    }
    else if (dayOfWeek === 6) { // SATURDAY
        const isSupportWeek = Math.abs(weekIndex) % 2 === 0;
        if (isSupportWeek) {
            // Support week: apoyo present cooks (blue first, then red)
            const satCook = dayWorkers.find(e => e.color === 'blue') ||
                            dayWorkers.find(e => e.color === 'red');
            if (satCook) lunchChef = satCook.name;
        } else {
            // Non-support week: rotation alternates by non-support saturday count
            // Non-support sat count = number of odd weekIndexes up to this one
            const nonSupportSatNum = Math.floor((Math.abs(weekIndex) + 1) / 2);
            const rotIdx = nonSupportSatNum % rotationPool.length;
            const satRotCook = rotationPool[rotIdx];
            // Must be a daytime worker (not covering Verde night)
            if (satRotCook && dayWorkers.some(e => e.id === satRotCook.id)) {
                lunchChef = satRotCook.name;
            } else {
                const fallback = dayWorkers.find(e => ['grey','yellow','orange'].includes(e.color));
                if (fallback) lunchChef = fallback.name;
            }
        }
    }
    else if (dayOfWeek === 0) { // SUNDAY
        // The rotation worker doing Shift B (weeklyShiftType === 1) works Sundays and cooks
        const R = rotationPool.length;
        const sunCook = rotationPool.find((emp, empIdx) => {
            const shiftType = (empIdx + Math.abs(weekIndex)) % R;
            return shiftType === 1 && dayWorkers.some(e => e.id === emp.id);
        }) || dayWorkers.find(e => ['grey','yellow','orange'].includes(e.color))
          || dayWorkers.find(e => e.color === 'blue')
          || dayWorkers.find(e => e.color === 'red');
        if (sunCook) lunchChef = sunCook.name;
    }

    // 2. BATHROOM CLEANING (09:00 - 11:00)
    // Done by: Rojo, Amarillo, Gris, Naranja (non-green, non-blue day workers)
    workingEmployees.forEach(emp => {
        if (emp.color === 'red') {
            bathroomCleaners.push({ name: emp.name, task: 'Lavar Baño Público (Específico)', color: 'red' });
        } else if (emp.color === 'yellow') {
            bathroomCleaners.push({ name: emp.name, task: 'Lavar Baños del Personal/Clientes', color: 'yellow' });
        } else if (emp.color === 'grey') {
            bathroomCleaners.push({ name: emp.name, task: 'Lavar Baños de Oficina/Clientes', color: 'grey' });
        } else if (emp.color === 'orange') {
            bathroomCleaners.push({ name: emp.name, task: 'Lavar Baños de Entrada/Clientes', color: 'orange' });
        }
    });

    // 3. GENERAL CLEANING (Aseo General)
    if (dayOfWeek === 0) {
        const supportChef = workingEmployees.find(e => e.color === 'red' || e.color === 'blue');
        if (supportChef) {
            generalCleaner = supportChef.name;
        } else {
            const workingChef = workingEmployees.find(e => ['yellow', 'grey', 'orange'].includes(e.color));
            if (workingChef) generalCleaner = workingChef.name;
        }
    } else {
        // Rotate general cleaning daily among day workers
        const dayOfMonth = date.getDate();
        const cleaners = workingEmployees.filter(e => e.color !== 'green');
        if (cleaners.length > 0) {
            generalCleaner = cleaners[dayOfMonth % cleaners.length].name;
        }
    }

    return {
        lunchChef,
        bathroomCleaners,
        generalCleaner
    };
}

let selectedDate = null;

function selectDay(dateStr) {
    selectedDate = dateStr;
    const dateParts = dateStr.split('-');
    const dateObj = new Date(dateParts[0], dateParts[1] - 1, dateParts[2]);
    const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    
    document.getElementById('selected-date-str').innerText = dateObj.toLocaleDateString('es-ES', options);
    document.getElementById('selected-tasks-date-str').innerText = dateObj.toLocaleDateString('es-ES', options);
    
    // Render Shifts
    const listContainer = document.getElementById('daily-shifts-list');
    listContainer.innerHTML = '';
    
    employees.forEach(emp => {
        const shift = getShiftForDateAndEmployee(dateStr, emp);
        const isOverridden = overrides[dateStr] && overrides[dateStr][emp.id];
        const rec = getAttendanceStatus(dateStr, emp.id);
        const attLabel = { present: '', absent: '<span class="att-badge absent">AUSENTE</span>', replaced: '<span class="att-badge replaced">REEMPLAZADO</span>' };
        const attBadge = shift !== 'Descanso' ? (attLabel[rec.status] || '') : '';

        const item = document.createElement('div');
        item.classList.add('daily-shift-item', `border-${emp.color}`);
        if (shift !== 'Descanso' && rec.status === 'absent')   item.classList.add('att-absent');
        if (shift !== 'Descanso' && rec.status === 'replaced') item.classList.add('att-replaced');
        item.innerHTML = `
            <span class="emp-name">${emp.name} <span class="badge bg-${emp.color}">${emp.color}</span>${attBadge}</span>
            <span class="shift-time">${shift} ${isOverridden ? '<i class="fa-solid fa-user-pen" style="color: var(--primary); font-size:12px;"></i>' : ''}</span>
            <span style="display:flex;gap:8px;align-items:center;flex-shrink:0">
                ${shift !== 'Descanso' ? `<button class="btn-att-register" onclick="event.stopPropagation()" data-att="1">
                    <i class="fa-solid fa-clipboard-user"></i>
                    <span>Asistencia</span>
                </button>` : ''}
                <span class="edit-indicator"><i class="fa-solid fa-pen"></i> Editar</span>
            </span>
        `;
        item.addEventListener('click', () => openShiftOverrideModal(dateStr, emp, shift));
        const attBtn = item.querySelector('[data-att]');
        if (attBtn) attBtn.addEventListener('click', (e) => { e.stopPropagation(); openAttendanceModal(dateStr, emp, shift); });
        listContainer.appendChild(item);
    });

    // Render Tasks
    const tasksContainer = document.getElementById('daily-tasks-list');
    tasksContainer.innerHTML = '';
    
    const tasks = getTasksForDate(dateStr);
    
    // 1. Lunch Card
    const lunchItem = document.createElement('div');
    lunchItem.classList.add('daily-task-item', 'task-lunch');
    lunchItem.innerHTML = `
        <div class="task-title">
            <i class="fa-solid fa-utensils"></i>
            <span>Preparar Almuerzo (Cocina - ${taskSettings.lunchTime})</span>
        </div>
        <span class="task-assignee">${tasks.lunchChef}</span>
    `;
    lunchItem.addEventListener('click', () => {
        openTaskOverrideModal(dateStr, 'lunchChef', 'Preparar Almuerzo (Cocina)', tasks.lunchChef);
    });
    tasksContainer.appendChild(lunchItem);
    
    // 2. Bathrooms
    if (tasks.bathroomCleaners.length > 0) {
        tasks.bathroomCleaners.forEach((cleaner, idx) => {
            const bathItem = document.createElement('div');
            bathItem.classList.add('daily-task-item', 'task-bath');
            bathItem.style.borderLeftColor = `var(--color-${cleaner.color})`;
            bathItem.innerHTML = `
                <div class="task-title">
                    <i class="fa-solid fa-soap"></i>
                    <span>${cleaner.task} (${taskSettings.bathTime})</span>
                </div>
                <span class="task-assignee">${cleaner.name}</span>
            `;
            bathItem.addEventListener('click', () => {
                openTaskOverrideModal(dateStr, 'bathroomCleaners', cleaner.task, cleaner.name, idx);
            });
            tasksContainer.appendChild(bathItem);
        });
    } else {
        const noBathItem = document.createElement('div');
        noBathItem.classList.add('daily-task-item');
        noBathItem.innerHTML = `
            <div class="task-title">
                <i class="fa-solid fa-soap"></i>
                <span>Aseo de Baños (${taskSettings.bathTime})</span>
            </div>
            <span class="task-assignee">Nadie programado</span>
        `;
        tasksContainer.appendChild(noBathItem);
    }
    
    // 3. General Clean
    const generalItem = document.createElement('div');
    generalItem.classList.add('daily-task-item', 'task-general');
    generalItem.innerHTML = `
        <div class="task-title">
            <i class="fa-solid fa-broom"></i>
            <span>Aseo General del Parqueadero</span>
        </div>
        <span class="task-assignee">${tasks.generalCleaner}</span>
    `;
    generalItem.addEventListener('click', () => {
        openTaskOverrideModal(dateStr, 'generalCleaner', 'Aseo General del Parqueadero', tasks.generalCleaner);
    });
    tasksContainer.appendChild(generalItem);
}

// Render Employee Tab
function renderEmployeeList() {
    const list = document.getElementById('employee-list');
    list.innerHTML = '';
    
    employees.forEach(emp => {
        const card = document.createElement('div');
        card.classList.add('employee-card', `border-${emp.color}`);
        card.innerHTML = `
            <div class="emp-info">
                <h4>${emp.name}</h4>
                <span class="badge bg-${emp.color}">${emp.color}</span>
            </div>
            <div class="emp-actions">
                <button class="btn-icon edit" onclick="editEmployee('${emp.id}')"><i class="fa-solid fa-user-gear"></i></button>
                <button class="btn-icon delete" onclick="deleteEmployee('${emp.id}')"><i class="fa-solid fa-trash"></i></button>
            </div>
        `;
        list.appendChild(card);
    });
}

// --- Event Listeners & Modals ---
function setupEventListeners() {
    // Month Inputs
    document.getElementById('month-input').addEventListener('change', (e) => {
        const val = e.target.value.split('-');
        currentMonthDate = new Date(val[0], val[1] - 1, 1);
        renderCalendar();
        selectDay(`${val[0]}-${val[1]}-01`);
    });
    
    document.getElementById('prev-month-btn').addEventListener('click', () => {
        currentMonthDate.setMonth(currentMonthDate.getMonth() - 1);
        renderCalendar();
        const year = currentMonthDate.getFullYear();
        const month = String(currentMonthDate.getMonth() + 1).padStart(2, '0');
        selectDay(`${year}-${month}-01`);
    });
    
    document.getElementById('next-month-btn').addEventListener('click', () => {
        currentMonthDate.setMonth(currentMonthDate.getMonth() + 1);
        renderCalendar();
        const year = currentMonthDate.getFullYear();
        const month = String(currentMonthDate.getMonth() + 1).padStart(2, '0');
        selectDay(`${year}-${month}-01`);
    });
    
    // Add Employee Modal
    document.getElementById('open-add-emp-btn').addEventListener('click', () => {
        document.getElementById('emp-id').value = '';
        document.getElementById('emp-name').value = '';
        document.getElementById('emp-color').value = 'red';
        document.getElementById('modal-title').innerText = 'Agregar Empleado';
        document.getElementById('employee-modal').classList.add('active');
    });
    
    document.getElementById('close-emp-modal-btn').addEventListener('click', () => {
        document.getElementById('employee-modal').classList.remove('active');
    });
    document.getElementById('cancel-emp-btn').addEventListener('click', () => {
        document.getElementById('employee-modal').classList.remove('active');
    });

    // Confirm Delete Modal
    document.getElementById('close-confirm-delete-btn').addEventListener('click', () => {
        document.getElementById('confirm-delete-modal').classList.remove('active');
        _pendingDeleteId = null;
    });
    document.getElementById('cancel-delete-btn').addEventListener('click', () => {
        document.getElementById('confirm-delete-modal').classList.remove('active');
        _pendingDeleteId = null;
    });
    document.getElementById('confirm-delete-btn').addEventListener('click', () => {
        if (_pendingDeleteId) {
            employees = employees.filter(e => e.id !== _pendingDeleteId);
            saveEmployees();
            renderEmployeeList();
            renderCalendar();
            if (selectedDate) selectDay(selectedDate);
            _pendingDeleteId = null;
        }
        document.getElementById('confirm-delete-modal').classList.remove('active');
    });
    
    document.getElementById('employee-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const id = document.getElementById('emp-id').value;
        const name = document.getElementById('emp-name').value;
        const color = document.getElementById('emp-color').value;
        
        if (id) {
            // Edit
            const index = employees.findIndex(emp => emp.id === id);
            if (index !== -1) employees[index] = { id, name, color };
        } else {
            // New
            const newId = String(Date.now());
            employees.push({ id: newId, name, color });
        }
        
        saveEmployees();
        renderEmployeeList();
        renderCalendar();
        if (selectedDate) selectDay(selectedDate);
        document.getElementById('employee-modal').classList.remove('active');
    });
    
    // Shift Override Modal
    document.getElementById('close-shift-modal-btn').addEventListener('click', () => {
        document.getElementById('shift-modal').classList.remove('active');
    });
    document.getElementById('cancel-shift-btn').addEventListener('click', () => {
        document.getElementById('shift-modal').classList.remove('active');
    });
    
    document.getElementById('shift-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const dateStr = document.getElementById('shift-date').value;
        const empId = document.getElementById('shift-emp-id').value;
        const shiftVal = document.getElementById('shift-time').value.trim();
        
        if (!overrides[dateStr]) overrides[dateStr] = {};
        overrides[dateStr][empId] = shiftVal;
        
        saveOverrides();
        renderCalendar();
        selectDay(dateStr);
        document.getElementById('shift-modal').classList.remove('active');
    });

    // Auto-Generate Button (Just clears overrides for this month so it defaults to algorithm)
    document.getElementById('generate-btn').addEventListener('click', () => {
        if (confirm('¿Deseas recalcular automáticamente todos los turnos de este mes? Se eliminarán los cambios manuales hechos en este mes.')) {
            const year = currentMonthDate.getFullYear();
            const month = String(currentMonthDate.getMonth() + 1).padStart(2, '0');
            const prefix = `${year}-${month}`;
            
            // Delete overrides for this month
            Object.keys(overrides).forEach(key => {
                if (key.startsWith(prefix)) {
                    delete overrides[key];
                }
            });
            saveOverrides();
            renderCalendar();
            if (selectedDate && selectedDate.startsWith(prefix)) selectDay(selectedDate);
        }
    });

    // Export Excel CSV Button
    document.getElementById('export-btn').addEventListener('click', () => {
        exportToCSV();
    });

    // Settings Form
    document.getElementById('settings-form').addEventListener('submit', (e) => {
        e.preventDefault();
        taskSettings.bathTime = document.getElementById('settings-bath-time').value.trim();
        taskSettings.lunchTime = document.getElementById('settings-lunch-time').value.trim();
        saveTaskSettings();
        renderCalendar();
        if (selectedDate) selectDay(selectedDate);
        alert('Configuración de tareas guardada con éxito.');
    });

    // Task Override Modal Event Listeners
    document.getElementById('close-task-modal-btn').addEventListener('click', () => {
        document.getElementById('task-modal').classList.remove('active');
    });
    document.getElementById('cancel-task-btn').addEventListener('click', () => {
        document.getElementById('task-modal').classList.remove('active');
    });

    document.getElementById('reset-task-btn').addEventListener('click', () => {
        const form = document.getElementById('task-override-form');
        const dateStr = form.dataset.date;
        const taskKey = form.dataset.type;
        const idxStr = form.dataset.idx;

        if (taskOverrides[dateStr]) {
            if (taskKey === 'bathroomCleaners' && idxStr !== '') {
                const idx = parseInt(idxStr, 10);
                if (taskOverrides[dateStr].bathroomCleaners) {
                    // Just delete the array from overrides so it falls back to calculated defaults
                    delete taskOverrides[dateStr].bathroomCleaners;
                }
            } else {
                delete taskOverrides[dateStr][taskKey];
            }

            if (Object.keys(taskOverrides[dateStr]).length === 0) {
                delete taskOverrides[dateStr];
            }
            saveTaskOverrides();
            renderCalendar();
            selectDay(dateStr);
        }
        document.getElementById('task-modal').classList.remove('active');
    });

    document.getElementById('task-override-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const form = e.target;
        const dateStr = form.dataset.date;
        const taskKey = form.dataset.type;
        const idxStr = form.dataset.idx;
        const newAssignee = document.getElementById('task-override-assignee').value;

        if (!taskOverrides[dateStr]) {
            taskOverrides[dateStr] = {};
        }

        if (taskKey === 'bathroomCleaners' && idxStr !== '') {
            const idx = parseInt(idxStr, 10);
            const defaultTasks = calculateDefaultTasksForDate(dateStr);
            if (!taskOverrides[dateStr].bathroomCleaners) {
                taskOverrides[dateStr].bathroomCleaners = JSON.parse(JSON.stringify(defaultTasks.bathroomCleaners));
            }
            if (taskOverrides[dateStr].bathroomCleaners[idx]) {
                taskOverrides[dateStr].bathroomCleaners[idx].name = newAssignee;
                const emp = employees.find(e => e.name === newAssignee);
                if (emp) {
                    taskOverrides[dateStr].bathroomCleaners[idx].color = emp.color;
                }
            }
        } else {
            taskOverrides[dateStr][taskKey] = newAssignee;
        }

        saveTaskOverrides();
        renderCalendar();
        selectDay(dateStr);
        document.getElementById('task-modal').classList.remove('active');
    });
}

function openShiftOverrideModal(dateStr, employee, currentShift) {
    document.getElementById('shift-date').value = dateStr;
    document.getElementById('shift-emp-id').value = employee.id;
    document.getElementById('shift-emp-name').innerText = employee.name;
    document.getElementById('shift-time').value = currentShift;
    document.getElementById('shift-modal').classList.add('active');
}

function openTaskOverrideModal(dateStr, taskKey, taskDesc, currentAssignee, idx = null) {
    const form = document.getElementById('task-override-form');
    form.dataset.date = dateStr;
    form.dataset.type = taskKey;
    form.dataset.idx = idx !== null ? idx : '';

    document.getElementById('task-override-desc').innerText = taskDesc;

    const select = document.getElementById('task-override-assignee');
    select.innerHTML = '';
    
    // Populate select with all employees sorted alphabetically
    const sortedEmployees = [...employees].sort((a, b) => a.name.localeCompare(b.name));
    sortedEmployees.forEach(emp => {
        const option = document.createElement('option');
        option.value = emp.name;
        option.innerText = `${emp.name} (${emp.color})`;
        if (emp.name === currentAssignee) {
            option.selected = true;
        }
        select.appendChild(option);
    });

    document.getElementById('task-modal').classList.add('active');
}

// Global actions called from inline onclick attributes
window.editEmployee = function(id) {
    const emp = employees.find(e => e.id === id);
    if (emp) {
        document.getElementById('emp-id').value = emp.id;
        document.getElementById('emp-name').value = emp.name;
        document.getElementById('emp-color').value = emp.color;
        document.getElementById('modal-title').innerText = 'Modificar Empleado';
        document.getElementById('employee-modal').classList.add('active');
    }
};

let _pendingDeleteId = null;

window.deleteEmployee = function(id) {
    const emp = employees.find(e => e.id === id);
    if (!emp) return;
    _pendingDeleteId = id;
    document.getElementById('confirm-delete-name').innerText = emp.name;
    document.getElementById('confirm-delete-modal').classList.add('active');
};

// --- Excel CSV Export ---
function exportToCSV() {
    const year = currentMonthDate.getFullYear();
    const month = currentMonthDate.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    
    // CSV file header config for Spanish Excel
    let csvContent = "sep=;\r\n";
    
    // Headers: Employee Name, Employee Color, and then the days of the month
    let headers = ["EMPLEADO", "ROL/COLOR"];
    for (let day = 1; day <= daysInMonth; day++) {
        headers.push(`${day}`);
    }
    csvContent += headers.join(";") + "\r\n";
    
    // Add row for each employee
    employees.forEach(emp => {
        let row = [emp.name, emp.color.toUpperCase()];
        for (let day = 1; day <= daysInMonth; day++) {
            const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const shift = getShiftForDateAndEmployee(dateStr, emp);
            row.push(shift);
        }
        csvContent += row.join(";") + "\r\n";
    });
    
    // Trigger download
    const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const monthNames = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
    
    link.href = URL.createObjectURL(blob);
    link.setAttribute("download", `Horarios_Parking_Dorado_${monthNames[month]}_${year}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// Start app
window.onload = init;

// =====================================================================
// ATTENDANCE MODULE
// =====================================================================

function openAttendanceModal(dateStr, emp, shift) {
    const rec = getAttendanceStatus(dateStr, emp.id);
    document.getElementById('att-date').value   = dateStr;
    document.getElementById('att-emp-id').value = emp.id;
    document.getElementById('att-modal-title').innerText = `Asistencia: ${emp.name}`;
    const d = new Date(dateStr + 'T00:00:00');
    document.getElementById('att-modal-subtitle').innerText =
        d.toLocaleDateString('es-ES', { weekday:'long', year:'numeric', month:'long', day:'numeric' })
        + ` — ${shift}`;
    document.getElementById('att-notes').value = rec.notes || '';
    // Populate replacement dropdown
    const sel = document.getElementById('att-replacement');
    sel.innerHTML = '';
    employees.filter(e => e.id !== emp.id).forEach(e => {
        const o = document.createElement('option');
        o.value = e.id;
        o.innerText = e.name;
        if (e.id === rec.replacedBy) o.selected = true;
        sel.appendChild(o);
    });
    // Set radio button selection
    ['present','absent','replaced'].forEach(s => {
        const lbl = document.getElementById(`att-btn-${s}`);
        lbl.classList.remove(`selected-${s}`);
        if (rec.status === s) lbl.classList.add(`selected-${s}`);
    });
    document.getElementById('att-replacement-group').style.display =
        rec.status === 'replaced' ? 'flex' : 'none';
    document.getElementById('attendance-modal').classList.add('active');
}

function setupAttendanceListeners() {
    // Radio button clicks
    ['present','absent','replaced'].forEach(s => {
        const lbl = document.getElementById(`att-btn-${s}`);
        lbl.addEventListener('click', () => {
            ['present','absent','replaced'].forEach(x =>
                document.getElementById(`att-btn-${x}`).classList.remove(`selected-${x}`));
            lbl.classList.add(`selected-${s}`);
            document.getElementById('att-replacement-group').style.display =
                s === 'replaced' ? 'flex' : 'none';
        });
    });
    // Close / cancel
    ['close-att-modal-btn','cancel-att-btn'].forEach(id => {
        document.getElementById(id).addEventListener('click', () => {
            document.getElementById('attendance-modal').classList.remove('active');
        });
    });
    // Save
    document.getElementById('save-att-btn').addEventListener('click', () => {
        const dateStr = document.getElementById('att-date').value;
        const empId  = document.getElementById('att-emp-id').value;
        const status = document.querySelector('input[name="att-status"]:checked')?.value
            || [...['present','absent','replaced']].find(s =>
                document.getElementById(`att-btn-${s}`).classList.contains(`selected-${s}`));
        const replacedBy = status === 'replaced'
            ? document.getElementById('att-replacement').value : null;
        const notes = document.getElementById('att-notes').value.trim();
        if (!attendance[dateStr]) attendance[dateStr] = {};
        attendance[dateStr][empId] = { status: status || 'present', replacedBy, notes };
        saveAttendance();
        document.getElementById('attendance-modal').classList.remove('active');
        if (selectedDate === dateStr) selectDay(dateStr);
        renderReport();
    });
    // Reports tab buttons
    document.getElementById('export-report-btn').addEventListener('click', exportReportCSV);
    document.getElementById('print-report-btn').addEventListener('click', () => window.print());
}

// =====================================================================
// REPORTS MODULE
// =====================================================================

function renderReport() {
    const year  = currentMonthDate.getFullYear();
    const month = currentMonthDate.getMonth();
    const monthNames = ["Enero","Febrero","Marzo","Abril","Mayo","Junio",
        "Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
    document.getElementById('report-month-label').innerText = `${monthNames[month]} ${year}`;
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    // Compute stats per employee
    const stats = employees.map(emp => {
        let worked = 0, absent = 0, replaced = 0, rest = 0, scheduledDays = 0;
        const dayDetail = [];
        for (let d = 1; d <= daysInMonth; d++) {
            const ds = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
            const shift = getShiftForDateAndEmployee(ds, emp);
            const rec   = getAttendanceStatus(ds, emp.id);
            if (shift === 'Descanso') {
                rest++;
                dayDetail.push({ d, shift, status: 'rest' });
            } else {
                scheduledDays++;
                if (rec.status === 'absent') {
                    absent++;
                    dayDetail.push({ d, shift, status: 'absent', notes: rec.notes });
                } else if (rec.status === 'replaced') {
                    const repEmp = employees.find(e => e.id === rec.replacedBy);
                    replaced++;
                    dayDetail.push({ d, shift, status: 'replaced', replacedBy: repEmp?.name || 'Desconocido', notes: rec.notes });
                } else {
                    worked++;
                    dayDetail.push({ d, shift, status: 'present' });
                }
            }
        }
        return { emp, worked, absent, replaced, rest, scheduledDays, dayDetail };
    });

    // Render summary cards
    const grid = document.getElementById('report-summary-grid');
    grid.innerHTML = '';
    stats.forEach(s => {
        const pct = s.scheduledDays > 0 ? Math.round((s.worked / s.scheduledDays) * 100) : 0;
        const card = document.createElement('div');
        card.className = 'report-emp-card';
        card.innerHTML = `
            <div class="report-emp-card-header">
                <h4>${s.emp.name}</h4>
                <span class="badge bg-${s.emp.color}">${s.emp.color}</span>
            </div>
            <div class="report-stat"><span>✅ Días trabajados</span><span class="stat-worked">${s.worked}</span></div>
            <div class="report-stat"><span>❌ Ausencias</span><span class="stat-absent">${s.absent}</span></div>
            <div class="report-stat"><span>🔄 Reemplazado</span><span>${s.replaced}</span></div>
            <div class="report-stat"><span>💤 Descanso</span><span class="stat-rest">${s.rest}</span></div>
            <div class="report-bar-track"><div class="report-bar-fill" style="width:${pct}%"></div></div>
            <div style="font-size:11px;color:var(--text-muted);text-align:right">${pct}% asistencia</div>
        `;
        grid.appendChild(card);
    });

    // Render detailed table — one row per employee with summary + details
    const thead = document.getElementById('report-table-head');
    const tbody = document.getElementById('report-table-body');
    thead.innerHTML = `
        <th>Empleado</th><th>Rol</th><th>Prog.</th>
        <th>Trabajados</th><th>Ausencias</th><th>Reemplazos</th><th>Descansos</th><th>Detalle</th>`;
    tbody.innerHTML = '';
    stats.forEach(s => {
        const details = s.dayDetail
            .filter(dd => dd.status !== 'rest')
            .map(dd => {
                let chip = '';
                if (dd.status === 'present')  chip = `<span class="chip chip-worked">Día ${dd.d}</span>`;
                if (dd.status === 'absent')   chip = `<span class="chip chip-absent">Día ${dd.d}${dd.notes ? ': '+dd.notes : ''}</span>`;
                if (dd.status === 'replaced') chip = `<span class="chip chip-replaced">Día ${dd.d}→${dd.replacedBy}</span>`;
                return chip;
            }).join(' ');
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${s.emp.name}</strong></td>
            <td><span class="badge bg-${s.emp.color}">${s.emp.color}</span></td>
            <td>${s.scheduledDays}</td>
            <td class="cell-worked">${s.worked}</td>
            <td class="cell-absent">${s.absent}</td>
            <td>${s.replaced}</td>
            <td class="cell-rest">${s.rest}</td>
            <td style="max-width:300px;line-height:1.8">${details || '<span style="color:var(--text-muted)">—</span>'}</td>`;
        tbody.appendChild(tr);
    });
}

function exportReportCSV() {
    const year  = currentMonthDate.getFullYear();
    const month = currentMonthDate.getMonth();
    const monthNames = ["Enero","Febrero","Marzo","Abril","Mayo","Junio",
        "Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    let csv = "sep=;\r\nREPORTE DE ASISTENCIA - PARKING DORADO;" + monthNames[month] + " " + year + "\r\n\r\n";
    csv += "EMPLEADO;ROL;DIAS PROGRAMADOS;TRABAJADOS;AUSENCIAS;REEMPLAZOS;DESCANSOS;ASISTENCIA %\r\n";
    employees.forEach(emp => {
        let worked=0, absent=0, replaced=0, rest=0, sched=0;
        for (let d=1; d<=daysInMonth; d++) {
            const ds = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
            const shift = getShiftForDateAndEmployee(ds, emp);
            const rec   = getAttendanceStatus(ds, emp.id);
            if (shift==='Descanso') { rest++; }
            else { sched++; if(rec.status==='absent') absent++; else if(rec.status==='replaced') replaced++; else worked++; }
        }
        const pct = sched>0 ? Math.round(worked/sched*100) : 0;
        csv += `${emp.name};${emp.color.toUpperCase()};${sched};${worked};${absent};${replaced};${rest};${pct}%\r\n`;
    });
    csv += "\r\nDETALLE DIA A DIA\r\n";
    csv += "EMPLEADO;DIA;FECHA;TURNO;ESTADO;CUBIERTO POR;NOTAS\r\n";
    employees.forEach(emp => {
        for (let d=1; d<=daysInMonth; d++) {
            const ds = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
            const shift = getShiftForDateAndEmployee(ds, emp);
            const rec   = getAttendanceStatus(ds, emp.id);
            const repEmp = rec.replacedBy ? employees.find(e=>e.id===rec.replacedBy)?.name||'' : '';
            const status = shift==='Descanso' ? 'DESCANSO' : rec.status==='absent' ? 'AUSENTE' : rec.status==='replaced' ? 'REEMPLAZADO' : 'ASISTIO';
            csv += `${emp.name};${d};${ds};${shift};${status};${repEmp};${rec.notes||''}\r\n`;
        }
    });
    const blob = new Blob([new Uint8Array([0xEF,0xBB,0xBF]), csv], {type:'text/csv;charset=utf-8;'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.setAttribute('download', `Asistencia_Parking_Dorado_${monthNames[month]}_${year}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}
