// Fills the page when a list has nothing to show.
export default function ListMessage({ title, children }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 pt-24 text-center">
      <h2 className="text-lg font-medium">{title}</h2>
      {children}
    </div>
  )
}
