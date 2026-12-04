'use strict';
/* Export d'un événement vers le calendrier du téléphone / ordinateur (format .ics). */
Pith.ics = (() => {
  const pad = n => String(n).padStart(2, '0');
  const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

  function build(e) {
    const day = e.when.replace(/-/g, '');
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Pithiviers Agenda//FR', 'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT', `UID:${e.id}@pithiviers-agenda`, `DTSTAMP:${stamp()}`];
    if (e.time) {
      const [h, m] = e.time.split(':').map(Number);
      const endMin = Math.min(h * 60 + m + 120, 23 * 60 + 59);                 // durée par défaut : 2 h
      L.push(`DTSTART:${day}T${pad(h)}${pad(m)}00`, `DTEND:${day}T${pad(Math.floor(endMin / 60))}${pad(endMin % 60)}00`);
    } else {
      const next = new Date(e.when + 'T12:00:00'); next.setDate(next.getDate() + 1);
      L.push(`DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${next.getFullYear()}${pad(next.getMonth() + 1)}${pad(next.getDate())}`);
    }
    L.push(`SUMMARY:${esc(e.title)}`, `LOCATION:${esc(e.place + ', Pithiviers')}`);
    if (e.desc) L.push(`DESCRIPTION:${esc(e.desc)}`);
    L.push(`GEO:${e.lat.toFixed(5)};${e.lng.toFixed(5)}`);
    if (e.recur === 'weekly') L.push('RRULE:FREQ=WEEKLY');
    L.push('END:VEVENT', 'END:VCALENDAR');
    return L.join('\r\n');
  }

  function download(e) {
    const slug = e.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'evenement';
    const url = URL.createObjectURL(new Blob([build(e)], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = slug + '.ics';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return { build, download };
})();
