import { displayName, type ColumnDisplayNames } from '../../../../lib/columnDisplayNames';

export function MissingColumn({ columns, displayNames }: { columns: string[]; displayNames: ColumnDisplayNames }) {
  return (
    <div className="dashboard-card-missing">
      עמודה לא נמצאה בגיחה זו: {columns.map((c) => displayName(displayNames, c)).join(', ')}
    </div>
  );
}
