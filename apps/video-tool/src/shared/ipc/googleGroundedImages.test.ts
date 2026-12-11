import { describe,expect,it } from 'vitest'
import { groundedImageHttpsUrl,validateGroundedSearchSuggestions } from './googleGroundedImages'
const html='<style>.x{color:#222;background:rgb(255,255,255);font-family:Arial}</style><div class="x"><a href="https://www.google.com/search?q=bird&amp;hl=en" target="_blank">Bird</a><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0" fill="#4285f4"/></svg></div>'
describe('original passive search suggestion validation',()=>{
 it('preserves the original fragment and returns only validated destinations',()=>{expect(validateGroundedSearchSuggestions(html)).toEqual(['https://www.google.com/search?q=bird&hl=en']);expect(html).toContain('&amp;')})
 it.each([
 '<script>alert(1)</script>','<img src="https://tracker.example/pixel">','<a href="javascript:alert(1)">x</a>',
 '<a href="https://google.com" onclick="alert(1)">x</a>','<iframe src="https://google.com"></iframe>',
 '<div style="background:url(https://tracker.example/x)"><a href="https://google.com">x</a></div>',
 '<style>.x{background:image-set("https://tracker.example/x" 1x)}</style><a href="https://google.com">x</a>',
 '<style>@import "https://tracker.example/x";</style><a href="https://google.com">x</a>',
 '<style>@font-face{src:local("private")}</style><a href="https://google.com">x</a>',
 '<svg><foreignObject><a href="https://google.com">x</a></foreignObject></svg>',
 '<a href="https://google.com" ping="https://tracker.example">x</a>',
 '<a href="https://google.com" download="private">x</a>',
 '<a href="https://127.0.0.1">x</a>','<a href="https://user:secret@example.com">x</a>',
 '<div><a href="https://google.com">x</div>','<div>no suggestions</div>',
 ])('fails closed without repairing unsupported markup: %s',value=>expect(()=>validateGroundedSearchSuggestions(value)).toThrow())
 it.each(['file:///private','http://example.com','https://localhost/x','https://10.0.0.1/x','https://example.com:444/x','https://[::1]/'])('rejects unsafe destination %s',value=>expect(()=>groundedImageHttpsUrl(value)).toThrow())
})

it('rejects external SVG paint without rewriting the fragment',()=>expect(()=>validateGroundedSearchSuggestions('<svg><path fill="url(https://tracker.example/x)" d="M0 0"/></svg><a href="https://google.com">x</a>')).toThrow())
