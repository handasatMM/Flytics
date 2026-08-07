export function MissingColumn({ columns }: { columns: string[] }) {
  return (
    <div className="dashboard-card-missing">
      עמודה לא נמצאה בגיחה זו: {columns.join(', ')}
    </div>
  );
}
