import {esc,icon} from './ui.js';

export function settingsRow(label,key,description,{disabled=false,expanded}={}){
 return `<button type="button" class="settings-row" data-s="${key}" aria-label="${esc(label)}" aria-description="${esc(description)}"${disabled?' disabled data-unavailable="true"':''}${expanded===undefined?'':` aria-expanded="${expanded}"`}><span class="settings-row-copy"><span data-settings-row-title>${esc(label)}</span><small>${esc(description)}</small></span>${icon('chevron-right',18)}</button>`;
}

export function updateSettingsRow(row,label,description){
 row.setAttribute('aria-label',label);row.setAttribute('aria-description',description);
 row.querySelector('[data-settings-row-title]').textContent=label;row.querySelector('small').textContent=description;
}
