import Image from 'next/image';

export function LexoraLogo({ dark = false, className = '' }: { dark?: boolean; className?: string }) {
  return (
    <Image
      src={dark ? '/brand/lexora-logo-dark.svg' : '/brand/lexora-logo.svg'}
      width={154}
      height={44}
      className={`lexora-logo ${className}`.trim()}
      alt="Lexora"
      priority
    />
  );
}

export function MatrixMark({ className = '', animated = false, dark = false }: { className?: string; animated?: boolean; dark?: boolean }) {
  return (
    <Image
      src={dark ? '/brand/lexora-mark-dark.svg' : '/brand/lexora-mark.svg'}
      width={256}
      height={256}
      className={`matrix-mark ${animated ? 'matrix-thinking' : ''} ${className}`.trim()}
      alt=""
      aria-hidden="true"
    />
  );
}
