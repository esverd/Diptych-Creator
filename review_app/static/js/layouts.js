/* Layout snapshots are kept in workspaces so changed files cannot alter existing work. */
const Layouts = (() => {
    const clone = value => JSON.parse(JSON.stringify(value));
    const keys = pair => pair.template ? pair.template.cells.map(cell => cell.id) : ['1', '2'];
    const get = (pair, key) => pair.template ? (Object.hasOwn(pair.assignments || {}, key) ? pair.assignments[key] : null) : pair[`image${key}`] || null;
    function set(pair, key, value) {
        if (pair.template) pair.assignments[key] = value;
        else pair[`image${key}`] = value;
    }
    const photos = pair => keys(pair).map(key => get(pair, key));
    function validate(template) {
        const id = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
        const num = (n, positive = false) => typeof n === 'number' && Number.isFinite(n) && n <= 100000 && (positive ? n > 0 : n >= 0);
        if (!template || template.version !== 1 || typeof template.id !== 'string' || !id.test(template.id) || typeof template.name !== 'string' || !template.name.trim() || template.name.length > 100) throw Error('Invalid layout template');
        if (template.default_fit_mode !== undefined && !['fill','fit'].includes(template.default_fit_mode)) throw Error('Invalid default photo framing');
        const c = template.canvas;
        if (!c || !['mm','in','px'].includes(c.unit) || !num(c.width,true) || !num(c.height,true) || !/^#[a-f0-9]{6}$/i.test(c.background)) throw Error('Invalid layout canvas');
        if (!Array.isArray(template.cells) || !template.cells.length || template.cells.length > 24) throw Error('Invalid layout cells');
        const seen = new Set(), previous = [];
        for (const cell of template.cells) {
            if (!cell || typeof cell.id !== 'string' || !id.test(cell.id) || seen.has(cell.id) || !num(cell.x) || !num(cell.y) || !num(cell.width,true) || !num(cell.height,true) || cell.x+cell.width>c.width+1e-9 || cell.y+cell.height>c.height+1e-9) throw Error('Invalid layout cell');
            if (previous.some(p => cell.x < p.x+p.width && cell.x+cell.width > p.x && cell.y < p.y+p.height && cell.y+cell.height > p.y)) throw Error('Overlapping layout cells');
            seen.add(cell.id); previous.push(cell);
        }
        return clone(template);
    }
    function change(pair, template) {
        const oldKeys = keys(pair), oldPhotos = oldKeys.map(key => [key, get(pair,key)]);
        const out = clone(pair);
        delete out.image1; delete out.image2; delete out.assignments; delete out.template;
        if (template) { out.template = validate(template); out.assignments = {}; }
        for (const key of keys(out)) {
            const matching = oldPhotos.find(([id]) => id === key);
            set(out,key,matching?.[1] || null);
        }
        const assigned = new Set(photos(out).filter(Boolean).map(photo => photo.path));
        const remaining = oldPhotos.map(([,photo]) => photo).filter(photo => photo && !assigned.has(photo.path));
        for (const key of keys(out)) if (!get(out,key) && remaining.length) set(out,key,remaining.shift());
        const retained = new Set(photos(out).filter(Boolean).map(photo => photo.path));
        return {pair:out, unassigned:oldPhotos.filter(([,photo]) => photo && !retained.has(photo.path)).map(([,photo]) => photo)};
    }
    return {keys,get,set,photos,validate,change};
})();
if (typeof module !== 'undefined') module.exports = Layouts;
