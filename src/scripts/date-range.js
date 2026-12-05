// Client side of DateRange.astro. Plain JavaScript on purpose: the project's worker typings
// replace the browser's Element types, so DOM code is not checked as TypeScript here.
import { daysBetween, lastDayOf, previousPeriod, shiftDay, shiftMonth } from '../lib/period';

  const BN = '০১২৩৪৫৬৭৮৯';
  const bn = (v) => String(v).replace(/\d/g, (d) => BN[Number(d)]);
  const MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
  // Saturday first, as the week is counted here.
  const WEEKDAYS = ['শনি', 'রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র'];
  const FIRST_YEAR = 2015;
  const full = (d) => `${bn(Number(d.slice(8)))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${bn(d.slice(0, 4))}`;

  document.querySelectorAll('[data-range]').forEach((root) => {
    const details = root.querySelector('details');
    const summary = root.querySelector('summary');
    const form = root.querySelector('form');
    const from = form.querySelector('[data-input-from]');
    const to = form.querySelector('[data-input-to]');
    const cals = root.querySelector('[data-cals]');
    const nav = root.querySelector('[data-nav]');
    const prevBtn = root.querySelector('[data-prev]');
    const nextBtn = root.querySelector('[data-next]');
    const monthSel = root.querySelector('[data-month]');
    const yearSel = root.querySelector('[data-year]');
    const hint = root.querySelector('[data-hint]');
    const apply = root.querySelector('[data-apply]');
    const custom = root.querySelector('[data-custom]');
    const presets = [...root.querySelectorAll('[data-preset]')];
    const compare = root.querySelector('[data-compare]');
    const compareValue = root.querySelector('[data-compare-value]');
    const compareHint = root.querySelector('[data-compare-hint]');
    const today = root.dataset.today;
    const max = Number(root.dataset.max);
    const thisMonth = today.slice(0, 7);

    const applied = { from: from.value, to: to.value, compare: compare?.checked ?? false };
    let manual = false;
    let picking = false; // true after the first click, waiting for the end date
    let hover = '';
    let anchor = thisMonth; // the left month

    const startMonth = () => {
      const m = (to.value || today).slice(0, 7);
      // Show the range's end on the right, so the last month is visible.
      return shiftMonth(m > thisMonth ? thisMonth : m, -1) < `${FIRST_YEAR}-01` ? `${FIRST_YEAR}-01` : shiftMonth(m > thisMonth ? thisMonth : m, -1);
    };

    for (let m = 0; m < 12; m++) monthSel.append(new Option(MONTHS[m], String(m + 1).padStart(2, '0')));
    for (let y = Number(today.slice(0, 4)); y >= FIRST_YEAR; y--) yearSel.append(new Option(bn(y), String(y)));

    const isPreset = (p) => p.dataset.from === from.value && p.dataset.to === to.value;

    function paint() {
      const days = from.value && to.value ? daysBetween(from.value, to.value) : 0;
      const valid = days >= 1 && days <= max && to.value <= today;
      // While picking the end date, show where the mouse is.
      const lo = picking && hover ? (hover < from.value ? hover : from.value) : from.value;
      const hi = picking && hover ? (hover < from.value ? from.value : hover) : to.value;
      cals.querySelectorAll('[data-day]').forEach((b) => {
        const d = b.dataset.day;
        const inRange = d >= lo && d <= hi;
        b.setAttribute('aria-pressed', String(inRange));
        b.dataset.edge = d === lo || d === hi ? 'true' : '';
        b.dataset.start = d === lo ? 'true' : '';
        b.dataset.end = d === hi ? 'true' : '';
      });
      presets.forEach((p) => p.setAttribute('aria-pressed', String(!manual && isPreset(p))));
      custom.setAttribute('aria-pressed', String(manual || !presets.some(isPreset)));
      apply.disabled = !valid;
      hint.textContent = picking
        ? 'শুরুর তারিখ বাছা হয়েছে। এবার শেষের তারিখ বাছুন।'
        : days < 1
          ? 'শুরু ও শেষের তারিখ বাছুন।'
          : days > max
            ? `সর্বোচ্চ ${bn(max)} দিন বাছা যায়। (এখন ${bn(days)} দিন)`
            : `${bn(days)} দিন বাছা হয়েছে · বাংলাদেশ সময় · দুটো তারিখই ধরা হয়`;
      if (compare && compareValue && compareHint) {
        compareValue.value = compare.checked ? '1' : '0';
        compareHint.textContent = compare.checked && valid ? (() => { const p = previousPeriod(from.value, to.value); return `তুলনার সময়: ${full(p.from)} – ${full(p.to)}`; })() : '';
      }
    }

    function render(focus) {
      cals.replaceChildren();
      monthSel.value = anchor.slice(5);
      yearSel.value = anchor.slice(0, 4);
      prevBtn.disabled = anchor <= `${FIRST_YEAR}-01`;
      nextBtn.disabled = shiftMonth(anchor, 1) >= thisMonth;
      for (const offset of [0, 1]) {
        const month = shiftMonth(anchor, offset);
        const box = document.createElement('section');
        const title = document.createElement('h3');
        title.textContent = `${MONTHS[Number(month.slice(5)) - 1]} ${bn(month.slice(0, 4))}`;
        box.append(title);
        const grid = document.createElement('div');
        grid.className = 'dr__grid';
        grid.setAttribute('role', 'group');
        grid.setAttribute('aria-label', title.textContent);
        for (const w of WEEKDAYS) {
          const s = document.createElement('span');
          s.textContent = w;
          s.setAttribute('aria-hidden', 'true');
          grid.append(s);
        }
        const first = `${month}-01`;
        for (let n = 0; n < (new Date(`${first}T00:00:00Z`).getUTCDay() + 1) % 7; n++) grid.append(document.createElement('i'));
        for (let d = first; d <= lastDayOf(month); d = shiftDay(d, 1)) {
          const b = document.createElement('button');
          b.type = 'button';
          b.dataset.day = d;
          b.textContent = bn(Number(d.slice(8)));
          b.setAttribute('aria-label', full(d));
          b.disabled = d > today;
          if (d === today) b.dataset.today = 'true';
          b.addEventListener('click', () => pick(d));
          b.addEventListener('mouseenter', () => { if (picking) { hover = d; paint(); } });
          b.addEventListener('keydown', (e) => key(e, d));
          grid.append(b);
        }
        box.append(grid);
        cals.append(box);
      }
      paint();
      if (focus) cals.querySelector(`[data-day="${focus}"]`)?.focus();
    }

    function pick(d) {
      manual = true;
      if (!picking) {
        from.value = d;
        to.value = d;
        picking = true;
      } else {
        const a = from.value;
        from.value = d < a ? d : a;
        to.value = d < a ? a : d;
        picking = false;
      }
      hover = '';
      paint();
    }

    function key(e, d) {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (step === undefined) return;
      e.preventDefault();
      let target = shiftDay(d, step);
      if (target > today) target = today;
      if (target.slice(0, 7) < FIRST_YEAR + '-01') return;
      const m = target.slice(0, 7);
      if (m < anchor) anchor = m;
      else if (m > shiftMonth(anchor, 1)) anchor = shiftMonth(m, -1);
      render(target);
    }

    function reload() {
      from.value = applied.from;
      to.value = applied.to;
      if (compare) compare.checked = applied.compare;
      manual = false;
      picking = false;
      hover = '';
      anchor = startMonth();
      render();
    }

    function close(restoreFocus) {
      details.open = false;
      reload();
      if (restoreFocus) summary.focus();
    }

    nav.hidden = false;
    cals.hidden = false;
    prevBtn.addEventListener('click', () => { anchor = shiftMonth(anchor, -1); render(); });
    nextBtn.addEventListener('click', () => { anchor = shiftMonth(anchor, 1); render(); });
    const jump = () => {
      let m = `${yearSel.value}-${monthSel.value}`;
      // The right hand month is the one that may not pass this month.
      if (m >= thisMonth) m = shiftMonth(thisMonth, -1);
      anchor = m < `${FIRST_YEAR}-01` ? `${FIRST_YEAR}-01` : m;
      render();
    };
    monthSel.addEventListener('change', jump);
    yearSel.addEventListener('change', jump);
    presets.forEach((p) =>
      p.addEventListener('click', () => {
        manual = false;
        picking = false;
        from.value = p.dataset.from;
        to.value = p.dataset.to;
        anchor = startMonth();
        render();
      }),
    );
    custom.addEventListener('click', () => { manual = true; picking = false; from.focus(); paint(); });
    compare?.addEventListener('change', paint);
    [from, to].forEach((i) =>
      i.addEventListener('change', () => {
        manual = true;
        picking = false;
        if (from.value && to.value && from.value > to.value) [from.value, to.value] = [to.value, from.value];
        if (to.value > today) to.value = today;
        if (from.value > today) from.value = today;
        anchor = startMonth();
        render();
      }),
    );
    root.querySelector('[data-cancel]').addEventListener('click', () => close(true));
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && details.open) {
        e.preventDefault();
        close(true);
      }
    });
    // A click anywhere outside closes the panel and drops unapplied choices.
    document.addEventListener('pointerdown', (e) => {
      if (details.open && !root.contains(e.target)) close(false);
    });
    details.addEventListener('toggle', () => {
      if (details.open) {
        // Only one picker open at a time.
        document.querySelectorAll('[data-range] details[open]').forEach((o) => { if (o !== details) o.open = false; });
        anchor = startMonth();
        render();
        // Open to the left instead when the panel would run off the right edge.
        root.classList.remove('dr--flip');
        const box = form.getBoundingClientRect();
        if (box.right > window.innerWidth - 8 && !root.classList.contains('dr--end')) root.classList.add('dr--flip');
      }
    });
    form.addEventListener('submit', (e) => {
      if (apply.disabled) e.preventDefault();
    });
    reload();
  });
