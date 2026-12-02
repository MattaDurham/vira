// Drive time from home to one place, asked of Apple Maps on this Mac.
//
// server/traveltime.py compiles this once (swiftc) into data/bin and runs
// it with two arguments: the home address and the place a message names.
// It prints one JSON object and exits 0, or prints {"error": ...} and exits
// 1. Nothing here is stored; the Python side caches the answer.
//
//   {"home": {"name", "lat", "lon"},
//    "candidates": [{"name", "address", "lat", "lon"}],  up to five matches, nearest
//                                              to home first
//    "minutes": 194.0, "km": 302.6}            the drive to the first match
//
// The place search is biased to the region around home, so "Springfield"
// asked from New York still lists Springfield, MA if that is the only match;
// the caller judges distance and ambiguity, not this helper.

import Foundation
import MapKit

func fail(_ message: String) -> Never {
    let out = try! JSONSerialization.data(withJSONObject: ["error": message])
    FileHandle.standardOutput.write(out)
    exit(1)
}

// Spin the run loop until done() or the deadline; MapKit replies on it.
func wait(seconds: Double, _ done: () -> Bool) -> Bool {
    let deadline = Date().addingTimeInterval(seconds)
    while !done() {
        if Date() > deadline { return false }
        RunLoop.current.run(until: Date().addingTimeInterval(0.05))
    }
    return true
}

func search(_ query: String, near: CLLocationCoordinate2D?) -> [MKMapItem] {
    let request = MKLocalSearch.Request()
    request.naturalLanguageQuery = query
    if let near = near {
        request.region = MKCoordinateRegion(center: near, latitudinalMeters: 150_000,
                                            longitudinalMeters: 150_000)
    }
    var items: [MKMapItem]? = nil
    var finished = false
    MKLocalSearch(request: request).start { response, _ in
        items = response?.mapItems ?? []
        finished = true
    }
    if !wait(seconds: 20, { finished }) { fail("Apple Maps did not answer the place search in 20 seconds.") }
    return items ?? []
}

func describe(_ item: MKMapItem) -> [String: Any] {
    let mark = item.placemark
    return ["name": item.name ?? mark.title ?? "", "address": mark.title ?? "",
            "lat": mark.coordinate.latitude, "lon": mark.coordinate.longitude]
}

let args = CommandLine.arguments
if args.count != 3 { fail("usage: traveltime <home address> <place>") }
guard let home = search(args[1], near: nil).first else { fail("Apple Maps could not find the home address.") }
let homeAt = CLLocation(latitude: home.placemark.coordinate.latitude,
                        longitude: home.placemark.coordinate.longitude)
let found = search(args[2], near: home.placemark.coordinate).sorted {
    homeAt.distance(from: CLLocation(latitude: $0.placemark.coordinate.latitude,
                                     longitude: $0.placemark.coordinate.longitude))
        < homeAt.distance(from: CLLocation(latitude: $1.placemark.coordinate.latitude,
                                           longitude: $1.placemark.coordinate.longitude))
}
var out: [String: Any] = ["home": describe(home), "candidates": found.prefix(5).map(describe)]
if let target = found.first {
    let request = MKDirections.Request()
    request.source = home
    request.destination = target
    request.transportType = .automobile
    var finished = false
    MKDirections(request: request).calculateETA { response, error in
        if let response = response {
            out["minutes"] = response.expectedTravelTime / 60
            out["km"] = response.distance / 1000
        } else {
            out["route_error"] = error?.localizedDescription ?? "no route"
        }
        finished = true
    }
    if !wait(seconds: 20, { finished }) { fail("Apple Maps did not answer the drive time in 20 seconds.") }
}
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: out))
