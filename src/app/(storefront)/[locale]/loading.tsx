export default function StorefrontLoading() {
  return (
    <div className="mx-auto max-w-7xl animate-pulse space-y-6 px-4 py-10 sm:px-6 lg:px-8">
      <div className="h-8 w-48 bg-[#E4D9C7]" />
      <div className="h-4 w-80 max-w-full bg-[#EFE7D9]" />
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3, 4, 5, 6].map((idx) => (
          <div key={idx} className="space-y-3 border border-[#B89A62]/25 bg-white p-4">
            <div className="aspect-[3/4] w-full bg-[#EFE7D9]" />
            <div className="h-5 w-3/4 bg-[#E4D9C7]" />
            <div className="h-4 w-1/3 bg-[#EFE7D9]" />
          </div>
        ))}
      </div>
    </div>
  );
}
