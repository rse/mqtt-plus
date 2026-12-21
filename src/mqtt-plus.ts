/*
**  MQTT+ -- MQTT Communication Patterns
**  Copyright (c) 2018-2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**
**  Permission is hereby granted, free of charge, to any person obtaining
**  a copy of this software and associated documentation files (the
**  "Software"), to deal in the Software without restriction, including
**  without limitation the rights to use, copy, modify, merge, publish,
**  distribute, sublicense, and/or sell copies of the Software, and to
**  permit persons to whom the Software is furnished to do so, subject to
**  the following conditions:
**
**  The above copyright notice and this permission notice shall be included
**  in all copies or substantial portions of the Software.
**
**  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
**  EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
**  MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
**  IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
**  CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
**  TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
**  SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*/

/*  import necessary types  */
import type { APISchema } from "./mqtt-plus-api"
import { SinkTrait }      from "./mqtt-plus-sink"
import { VERSION, MIN_VERSION,
    version, minVersion,
    versionToNum }        from "./mqtt-plus-version"

/*  re-export most important types  */
export type *             from "./mqtt-plus-api"
export type *             from "./mqtt-plus-info"
export type { LogEvent }  from "./mqtt-plus-trace"

/*  export the default API class (as the sole export of this module, as an
    additional named run-time export would force CJS/UMD consumers into
    the awkward "MQTTp.default" access path)  */
export default class MQTTp<T extends APISchema = APISchema>
    extends SinkTrait<T> {
    /*  expose the version information  */
    static readonly VERSION      = VERSION
    static readonly MIN_VERSION  = MIN_VERSION
    static readonly version      = version
    static readonly minVersion   = minVersion
    static readonly versionToNum = versionToNum
}
