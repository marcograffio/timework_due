export function BrandMark({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg
      width={24}
      height={24}
      viewBox="0 0 32 32"
      className={className}
      fill="none"
      aria-hidden="true"
    >
      <rect width="16" height="16" fill="#2D251F" />
      <path d="M16 0H32V16C23.163 16 16 8.837 16 0Z" fill="#D63F34" />
      <path d="M0 16C8.837 16 16 23.163 16 32H0V16Z" fill="#E6A100" />
      <rect x="16" y="16" width="16" height="16" fill="#E5E5E4" />
      <circle cx="24" cy="24" r="4" fill="#FFFFFF" />
    </svg>
  );
}

export function BauhausBanner({ className = '' }: { className?: string }) {
  return (
    <svg
      width={320}
      height={200}
      viewBox="0 0 320 200"
      className={className}
      fill="none"
      aria-hidden="true"
    >
      <rect width="320" height="200" fill="#F7F7F5" />
      {/* Top right leaf shapes */}
      <path
        d="M200 60C200 26.863 226.863 0 260 0C260 33.137 233.137 60 200 60Z"
        fill="#2D251F"
      />
      <path
        d="M260 0C293.137 0 320 26.863 320 60C286.863 60 260 33.137 260 0Z"
        fill="#D63F34"
      />

      {/* Middle modular row */}
      <rect x="0" y="60" width="140" height="70" fill="#E5E5E4" />
      <rect x="140" y="60" width="60" height="70" fill="#E6A100" />
      <path
        d="M175 72H200V118H175C162.297 118 152 107.703 152 95C152 82.297 162.297 72 175 72Z"
        fill="#FFFFFF"
      />

      <rect x="200" y="60" width="60" height="140" fill="#D63F34" />
      <circle cx="230" cy="145" r="18" fill="#FFFFFF" />
      <path
        d="M230 138V152M223 145H237"
        stroke="#2D251F"
        strokeWidth="2"
        strokeLinecap="round"
      />

      {/* Middle right dark leaf + white dot */}
      <path
        d="M260 130C260 96.863 286.863 70 320 70V130H260Z"
        fill="#2D251F"
      />
      <circle cx="305" cy="115" r="5" fill="#FFFFFF" />

      {/* Bottom modular row */}
      <rect x="80" y="130" width="60" height="70" fill="#2D251F" />
      <path
        d="M80 130C113.137 130 140 156.863 140 190V200C106.863 200 80 173.137 80 140V130Z"
        fill="#FFFFFF"
      />
      <path
        d="M140 200C140 166.863 166.863 140 200 140C200 173.137 173.137 200 140 200Z"
        fill="#E6A100"
      />
      <rect x="260" y="130" width="60" height="70" fill="#E6A100" />
    </svg>
  );
}
