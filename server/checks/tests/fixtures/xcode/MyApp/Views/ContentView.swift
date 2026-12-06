import SwiftUI

struct ContentView: View {
    var body: some View {
        NavigationStack {
            List(Item.samples) { item in
                NavigationLink(item.title) { DetailView(item: item) }
            }
            .navigationTitle("Items")
        }
    }
}

#Preview {
    ContentView()
}
