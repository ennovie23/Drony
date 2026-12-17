import { useLayoutEffect, useRef, useState } from 'react';

// Size the image and its percentage-based detection overlay as one rectangle.
export default function FrameStage({ className, children }) {
    const ref = useRef(null);
    const [viewport, setViewport] = useState({ width: 0, height: 0 });
    const [ratio, setRatio] = useState(null);
    useLayoutEffect(() => {
        const parent = ref.current.parentElement;
        const observer = new ResizeObserver(([entry]) => setViewport(entry.contentRect));
        observer.observe(parent);
        return () => observer.disconnect();
    }, []);
    function imageLoaded(event) {
        const { naturalWidth, naturalHeight } = event.target;
        if (naturalWidth && naturalHeight) setRatio(naturalWidth / naturalHeight);
    }
    const width = ratio ? Math.min(viewport.width, viewport.height * ratio) : 0;
    return <div ref={ref} className={className} onLoadCapture={imageLoaded}
        style={{ width, height: ratio ? width / ratio : 0 }}>
        {children}
    </div>;
}
