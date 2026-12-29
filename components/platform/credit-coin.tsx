/** The credits coin (ridged blue edge, the ScalePods dots): shown wherever an amount of credits is. */
export function CreditCoin({ size = 14, className = "" }: { size?: number; className?: string }) {
    return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
            src="/scalepods-credit.svg"
            alt=""
            aria-hidden="true"
            width={size}
            height={size}
            draggable={false}
            className={`inline-block shrink-0 align-[-0.15em] ${className}`}
            style={{ width: size, height: size }}
        />
    );
}
