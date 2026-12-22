import React, { useState } from 'react';
import { call } from '../api.js';
import { Badge, Empty, Loading, PageAction, PageHeader, useAction, useData, useUi } from '../components/ui.jsx';
import RankBadge from '../components/RankBadge.jsx';
import GradeForm from '../components/GradeForm.jsx';
import { GRADE_RESULTS } from '../components/GradeForm.jsx';
import { fmtScore } from './Examenes.jsx';
import { fmtDate, fullName } from '../util.js';
import { matchesPerson, searchWords } from '../search.js';

// Historial de graduaciones (las de exámenes aprobados se agregan solas; acá también se cargan a mano las anteriores).
export default function Graduaciones() {
  const { confirm } = useUi();
  const act = useAction();
  const [grades, reload, error] = useData(() => call('listGrades'));
  const [editing, setEditing] = useState(null);
  const [search, setSearch] = useState('');

  const words = searchWords(search);
  const list = (grades || []).filter((g) => matchesPerson(g, words, [g.rank, g.discipline]));

  const remove = async (g) => {
    if (await confirm(`¿Eliminar la graduación «${g.rank}» de ${g.first_name} ${g.last_name}?\n\nEs definitivo: no se puede deshacer.`, { okLabel: 'Eliminar', danger: true })
      && await act(() => call('deleteGrade', g.id), 'Graduación eliminada')) reload();
  };

  return (
    <>
      <div className="toolbar">
        <input className="search" placeholder="Buscar por nombre, DNI, N.º, grado o disciplina…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="muted small">Las graduaciones de exámenes aprobados se agregan solas. Acá también podés cargar a mano las anteriores.</span>
        <PageAction><button className="btn btn-primary" onClick={() => setEditing({})}>+ Registrar graduación</button></PageAction>
      </div>
      {!grades ? <Loading error={error} /> : list.length === 0 ? (
        <Empty>{words.length ? 'No hay graduaciones que coincidan.' : 'Todavía no hay graduaciones registradas.'}</Empty>
      ) : (
        <div className="card card-flush">
          <table className="table table-hover">
            <thead><tr><th>Fecha</th><th>Alumno</th><th>Grado / faja</th><th>Disciplina</th><th>Resultado</th><th /></tr></thead>
            <tbody>
              {list.map((g) => (
                <tr key={g.id} onClick={() => setEditing(g)} title={g.notes === 'Examen aprobado' ? 'Viene de un examen aprobado' : undefined}>
                  <td data-sort={`${g.date}#${g.id}`}>{fmtDate(g.date)}</td>
                  <td><strong className="student-name">{fullName(g)}</strong></td>
                  <td><RankBadge rank={g.rank} /></td>
                  <td>{g.discipline || '—'}</td>
                  <td><ResultBadge result={g.result} />{!!g.from_exam && <span className="muted small"> · examen{g.exam_score != null && ` (nota ${fmtScore(g.exam_score)})`}</span>}</td>
                  <td className="right nowrap">
                    <button className="icon-btn" title="Eliminar graduación" aria-label="Eliminar graduación" onClick={(e) => { e.stopPropagation(); remove(g); }}>🗑</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <GradeForm grade={editing.id ? editing : null} studentId={editing.id ? editing.student_id : null}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </>
  );
}

export function ResultBadge({ result }) {
  const label = (GRADE_RESULTS.find(([k]) => k === result) || [, 'Aprobado'])[1];
  const tone = result === 'desaprobado' ? 'danger' : result === 'ausente' ? 'muted' : 'ok';
  return <Badge tone={tone}>{label}</Badge>;
}
